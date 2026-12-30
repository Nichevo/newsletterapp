import type { NewsPage as Page, NewsSettings, NewsStory, NewsView } from '@newsletterapp/shared';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigationType } from 'react-router-dom';
import { Markets, marketsUpdated } from '../components/Markets';
import { NewsCard, Spark } from '../components/NewsBits';
import { IconRefresh } from '../icons';
import { clock, count, dayName, ECONOMY, findStory, freshMarkets, freshPage, isEconomic, homeName, isSeen, loadNews, loadedNews, ms, place, topicName, whyNoNews } from '../news';

/**
 * Today's headlines from Newsdesk on the PC. The page is loaded once when the tab opens (and on
 * the refresh button), never on a timer: it only changes when Newsdesk has something worth it.
 */
export function NewsPage({ settings }: { settings: NewsSettings }) {
  const [view, setView] = useState<NewsView | null>(loadedNews());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const back = useNavigationType() === 'POP';
  const [topic, setTopic] = useState<string | null>(back ? place.topic : null);
  useEffect(() => {
    place.topic = topic;
  }, [topic]);

  const load = useCallback(() => {
    setBusy(true);
    loadNews()
      .then((v) => {
        setView(v);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load the news'))
      .finally(() => setBusy(false));
  }, []);
  useEffect(load, [load]);

  // Back from a story: where you were. Opened from the tab bar: the top.
  useLayoutEffect(() => {
    window.scrollTo({ top: back ? place.y : 0 });
    const keep = () => {
      if (window.location.pathname === '/news') place.y = window.scrollY;
    };
    window.addEventListener('scroll', keep, { passive: true });
    return () => window.removeEventListener('scroll', keep);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const latest = view ? freshPage(view) : null;
  const page = latest?.page ?? null;
  const top = useMemo(() => page?.top.slice(0, settings.stories) ?? [], [page, settings.stories]);
  const home = settings.home ? (page?.home ?? []) : [];
  const forYou = settings.forYou ? (page?.for_you ?? []) : [];

  // Economy is a page of its own: its stories from every list, then the market moves.
  const markets = view && settings.markets ? freshMarkets(view) : null;
  const economic = [...new Map([...(page?.top ?? []), ...home, ...forYou, ...(page?.economy ?? [])].filter(isEconomic).map((s) => [s.id, s])).values()];
  // One with a picture leads, the rest by importance; a full number of rows on a PC.
  const byWeight = economic.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const leader = byWeight.find((s) => s.picture) ?? byWeight[0];
  const economy = leader ? [leader, ...byWeight.filter((s) => s !== leader)].slice(0, settings.stories) : [];
  const hasEconomy = economy.length > 0 || !!markets;

  // The topics on the page, Economy first and then most stories first.
  const topics = new Map<string, number>();
  for (const s of [...top, ...home, ...forYou]) if (s.topics[0] && s.topics[0] !== 'economy' && s.topics[0] !== 'markets') topics.set(s.topics[0], (topics.get(s.topics[0]) ?? 0) + 1);
  const chips = [...(hasEconomy ? [ECONOMY] : []), ...[...topics].sort((a, b) => b[1] - a[1]).map(([k]) => k)];
  const picked = topic && chips.includes(topic) ? topic : null;
  const onEconomy = picked === ECONOMY;
  const only = (list: NewsStory[]) => (picked ? list.filter((s) => s.topics.includes(picked)) : list);
  const [key, near, mine] = [only(top), only(home), only(forYou)];

  if (!view) return <div className="page newspage">{error ? <div className="error">{error}</div> : <div className="spinner">Loading…</div>}</div>;

  const look = view.look;
  const grid = (list: NewsStory[], small: boolean, extra?: { atHome?: boolean; why?: boolean; lead?: boolean }) => (
    <div className={`ngrid ${small ? 'ngrid--small' : ''}`}>
      {list.map((s, i) => (
        <NewsCard key={s.id} story={s} seen={isSeen(view, s.id)} lead={extra?.lead && i === 0} atHome={extra?.atHome} why={extra?.why} />
      ))}
    </div>
  );

  return (
    <div className="page newspage">
      <header className="newshead">
        <div className="newshead__titles">
          {onEconomy && markets ? (
            <span className="topbar__eyebrow">{marketsUpdated(markets)}</span>
          ) : latest ? (
            <span className="topbar__eyebrow">
              Updated {when(ms(latest.edition.made_at))}: {latest.edition.reason}
            </span>
          ) : null}
          <h1>News</h1>
          {settings.trends && !onEconomy && page?.mood && (
            <span className="newshead__mood">
              News mood: {page.mood.bad}% bad, {page.mood.good}% good, {page.mood.vs.replace(/\s*\([^)]*\)\s*$/, '')}
            </span>
          )}
        </div>
        <button className="iconbtn" aria-label="Check for newer news" title="Check for newer news" onClick={load} disabled={busy}>
          <IconRefresh className={busy ? 'spin' : undefined} />
        </button>
        {(chips.length > 1 || hasEconomy) && (
          <div className="newshead__chips" role="group" aria-label="Topics">
            <button className="pill" aria-pressed={!picked} onClick={() => setTopic(null)}>
              All
            </button>
            {chips.map((k) => (
              <button key={k} className="pill" aria-pressed={picked === k} onClick={() => setTopic(k)}>
                {topicName(k)}
              </button>
            ))}
          </div>
        )}
      </header>

      {error && <div className="error">{error}</div>}

      {onEconomy ? (
        <>
          {economy.length > 0 && <NewsSection title="Economic news">{grid(economy, false, { lead: true })}</NewsSection>}
          {markets ? (
            <Markets page={markets} view={view} />
          ) : (
            settings.markets && <p className="newsend">{look?.markets?.problem ? `No market moves to show: ${look.markets.problem}.` : 'Market moves show here once your PC has sent some.'}</p>
          )}
        </>
      ) : !page || !latest ? (
        <div className="empty">
          <h2>No recent news from Newsdesk</h2>
          <p>{whyNoNews(view)}</p>
          <Link to="/settings#news" className="btn btn--small">
            News settings
          </Link>
        </div>
      ) : (
        <>
          {!picked && page.alert && (
            <div className="newsalert">
              <b>A storyline you watch: {page.alert.title}</b>
              <span>{page.alert.what}</span>
            </div>
          )}

          {key.length > 0 && <NewsSection title="Key stories">{grid(key, false, { lead: true })}</NewsSection>}
          {near.length > 0 && <NewsSection title={homeName(page.home_country)}>{grid(near, true, { atHome: true })}</NewsSection>}
          {mine.length > 0 && <NewsSection title="For you">{grid(mine, true, { why: true })}</NewsSection>}
          {!picked && (settings.trends || settings.lists) && <Lists page={page} view={view} settings={settings} />}

          <p className="newsend">
            That’s the news for now.
            {look?.checkedAt ? ` Newsdesk last looked at ${when(look.checkedAt)}` : ''}
            {look?.checkedAt ? (look.checkedAt > ms(latest.edition.made_at) && !look.problem ? ' and found nothing bigger.' : '.') : ''}
            {look?.problem ? ` ${look.problem}.` : ''}
          </p>
        </>
      )}
    </div>
  );
}

const when = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? clock(at) : `${clock(at)} on ${dayName(new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString())}`);

export function NewsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="newssection">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

const COVERAGE: Record<string, string> = {
  story: 'In the news',
  one: 'One outlet has it',
  none: 'No outlet has it',
  waiting: 'Not checked against the news yet',
};

/** The short lists after the stories. Each shows only when it has something. */
function Lists({ page, view, settings }: { page: Page; view: NewsView; settings: NewsSettings }) {
  const topics = settings.trends ? (page.topics ?? []) : [];
  const lines = settings.trends ? (page.storylines ?? []) : [];
  const searches = settings.trends ? (page.searches ?? []) : [];
  const worth = settings.lists ? (page.worth ?? []) : [];
  const coming = settings.lists ? (page.coming ?? []) : [];
  const home = homeName(page.home_country);
  return (
    <div className="nlists">
      {topics.length > 0 && (
        <NewsSection title="Busier or quieter than usual">
          {topics.map((t) => (
            <div key={t.key} className="nline">
              <span className="nline__main">
                <b>{t.name}</b>
                <span>
                  {count(t.today, 'new story', 'new stories')}
                  {t.normal !== null ? `, usually ${Math.round(t.normal)}` : ''}
                </span>
              </span>
              <Spark values={t.line} label={`${t.name}: new stories a day over two weeks`} quiet={t.vs.startsWith('-')} />
              <b className="nline__end">{t.vs}</b>
            </div>
          ))}
        </NewsSection>
      )}
      {lines.length > 0 && (
        <NewsSection title="Storylines on the move">
          {lines.map((l) => (
            <div key={l.id} className="nline">
              <span className="nline__main">
                <b>{l.title}</b>
                <span>{l.state === 'quiet' ? quietFor(l.last_seen) : `${count(l.this_week, 'article')} this week, ${l.last_week.toLocaleString()} last week`}</span>
              </span>
              <Spark values={l.line} label={`${l.title}: articles a day over two weeks`} quiet={l.state === 'quiet'} />
              <b className="nline__end">{l.state === 'quiet' ? '' : l.last_week > 0 ? `${(l.this_week / l.last_week).toFixed(1)}×` : 'New'}</b>
            </div>
          ))}
        </NewsSection>
      )}
      {searches.length > 0 && (
        <NewsSection title={home === 'At home' ? 'What people are searching for' : `${home} is searching for`}>
          {searches.map((s) => {
            const story = s.story_id ? findStory(view, s.story_id) : null;
            return (
              <div key={s.term} className="nline">
                <span className="nline__main">
                  <b>{s.english || s.term}</b>
                  <span>
                    {COVERAGE[s.coverage] ?? s.coverage}
                    {story && (
                      <>
                        : <Link to={`/news/${story.id}`}>{story.title}</Link>
                      </>
                    )}
                  </span>
                </span>
                {s.searches ? <span className="nline__n">{s.searches.toLocaleString()}+</span> : null}
              </div>
            );
          })}
        </NewsSection>
      )}
      {worth.length > 0 && (
        <NewsSection title="Worth a look">
          {worth.map((w, i) => (
            <div key={i} className="nline nline--said">
              <b>{w.name}</b>
              <span>{w.what}</span>
            </div>
          ))}
        </NewsSection>
      )}
      {coming.length > 0 && (
        <NewsSection title="Coming up">
          {coming.map((x, i) => (
            <div key={i} className="nline nline--said">
              <b>
                {x.approx ? 'About ' : ''}
                {dayName(x.day)}
                {x.day_to && x.day_to !== x.day ? ` to ${dayName(x.day_to)}` : ''}
              </b>
              <span>{x.what}</span>
            </div>
          ))}
        </NewsSection>
      )}
    </div>
  );
}

function quietFor(last: string | null): string {
  const days = last ? Math.floor((Date.now() - ms(last)) / 86_400_000) : 0;
  return days > 0 ? `Gone quiet: nothing for ${count(days, 'day')}` : 'Gone quiet';
}
