import { CATCH_UP_CHANCE_DEEP, CATCH_UP_CHANCE_KEEP, CATCH_UP_LEVELS, type AppSettings, type CatchUp, type CatchUpItem, type CatchUpLevel, type CatchUpListItem } from '@newsletterapp/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useNavigationType, useParams } from 'react-router-dom';
import { api } from '../api';
import { shortTime } from '../format';
import { setOpenedFrom } from '../openedFrom';

// Review > Day: the morning catch-up. What came in since the
// last one you finished, without the likely reads (they stay in the inbox and
// show greyed here), in themes the PC made, each cleared in one tap. The dial
// under the themes changes how much it takes in today; Clear all takes the rest.
// A few worth reading come first, and Clear takes news only: those few, and articles
// labelled information, stay in the inbox.

const KEEP_LABEL: Record<NonNullable<CatchUpItem['keep']>, string> = {
  followed: 'a story you follow',
  likely: 'Likely interesting',
  saved: 'a saved page',
  source: 'a source you often read',
  always: 'a source you always keep',
};

/** "2 Likely interesting", "1 from a story you follow": the kept-in-inbox line. */
const KEEP_COUNT: Record<NonNullable<CatchUpItem['keep']> | 'deep' | 'mine' | 'first' | 'info', (n: number) => string> = {
  first: (n) => `${n} picked out above`,
  info: (n) => `${n} information rather than news`,
  mine: (n) => `${n} you kept`,
  followed: (n) => `${n} in ${n === 1 ? 'a story' : 'stories'} you follow`,
  likely: (n) => `${n} Likely interesting`,
  saved: (n) => `${n} saved ${n === 1 ? 'page' : 'pages'}`,
  source: (n) => `${n} from sources you often read`,
  always: (n) => `${n} from sources you always keep`,
  deep: (n) => `${n} left for Normal and Deep`,
};

const SKIP_LABEL: Record<NonNullable<CatchUpItem['skip']>, (n: number) => string> = {
  advert: (n) => `${n} advert${n === 1 ? '' : 's'}`,
  unlikely: (n) => `${n} marked Probably not for you`,
  not_interested: (n) => `${n} from sources you often mark Not interested`,
};

const takesIn = (it: CatchUpItem, level: CatchUpLevel) => it.level !== 0 && it.level <= level;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const hourText = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'am' : 'pm'}`;

/**
 * How likely the article was to be a keep rather than one to clear, as a small pill beside Keep.
 * Tapping it shows what the figure is made of (a title alone doesn't show on a phone).
 */
function Chance({ item, open, onToggle }: { item: CatchUpItem; open: boolean; onToggle: () => void }) {
  if (item.keepChance === undefined) return null;
  const n = item.keepChance;
  const band = n >= CATCH_UP_CHANCE_KEEP ? 'hi' : n >= CATCH_UP_CHANCE_DEEP ? 'mid' : 'lo';
  return (
    <button
      type="button"
      className={`cu-chance cu-chance--${band}`}
      aria-expanded={open}
      aria-label={`Keep chance ${n}%`}
      title={`Keep chance ${n}%${item.keepWhy ? `: ${item.keepWhy}` : ''}`}
      onClick={onToggle}
    >
      {n}%
    </button>
  );
}

/** The line under a row once its keep chance is tapped. */
function ChanceWhy({ item }: { item: CatchUpItem }) {
  if (item.keepChance === undefined) return null;
  return (
    <span className="cu-chance-why">
      Keep chance {item.keepChance}%{item.keepWhy ? `: ${item.keepWhy}` : ''}. From {CATCH_UP_CHANCE_KEEP}% a source's articles stay in your inbox; from {CATCH_UP_CHANCE_DEEP}%, only Deep takes them.
    </span>
  );
}

/** The articles a catch-up left in your inbox, each opening in the reader. */
function KeptList({ items, mine, info }: { items: CatchUpItem[]; mine: Set<string>; info: Set<string> }) {
  return (
    <ul className="cu-rows cu-keptlist">
      {items.map((i) => (
        <li key={i.id}>
          <Link to={`/item/${i.id}`}>{i.subject}</Link>
          {i.line && <p>{i.line}</p>}
          <span className="cu-rows__meta">
            {i.sourceName ?? ''} · {shortTime(i.receivedAt)}
            {mine.has(i.id) ? ' · kept by you' : i.keep ? ` · ${KEEP_LABEL[i.keep]}` : info.has(i.id) ? ' · information' : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The page is drawn afresh whenever you come back to it: back from an article, the app
 * reloading onto a new version when it comes back to the screen, or reconnecting. What you
 * had open (See all, Show them), the dial and where you were are kept for this tab so it
 * comes back as you left it. The last answer is kept too, so it shows at once, not Loading.
 */
interface PlaceKept {
  open: string[];
  level: CatchUpLevel | null;
  y: number;
}
const placeKey = (id: string) => `catchup:place:${id}`;
function readPlace(id: string): PlaceKept | null {
  try {
    const raw = sessionStorage.getItem(placeKey(id));
    const p = raw ? (JSON.parse(raw) as Partial<PlaceKept>) : null;
    if (!p || !Array.isArray(p.open)) return null;
    return { open: p.open.filter((x): x is string => typeof x === 'string'), level: (p.level ?? null) as CatchUpLevel | null, y: Number(p.y) || 0 };
  } catch {
    return null;
  }
}
function keepPlace(id: string, place: PlaceKept) {
  try {
    sessionStorage.setItem(placeKey(id), JSON.stringify(place));
  } catch {
    // Not kept; the page just opens with everything folded.
  }
}
let lastAnswer: { latest: CatchUp | null; list: CatchUpListItem[] } | null = null;

interface Toast {
  text: string;
  ids: string[];
  /** Undo puts the catch-up back (Done) rather than the items. */
  done?: boolean;
}

/** /review/day: loads the settings the page needs for its tabs and wording. */
export function CatchUpRoute() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  useEffect(() => {
    api.settings().then(setSettings).catch(() => undefined);
  }, []);
  return <CatchUpPage settings={settings} />;
}

export function CatchUpPage({ settings }: { settings: AppSettings | null }) {
  const navigate = useNavigate();
  const navType = useNavigationType();
  const cached = lastAnswer?.latest ?? null;
  const cachedPlace = cached ? readPlace(cached.id) : null;
  const [cu, setCu] = useState<CatchUp | null>(cached);
  const [list, setList] = useState<CatchUpListItem[] | null>(lastAnswer?.list ?? null);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState<CatchUpLevel | null>(cachedPlace?.level ?? null);
  // Cleared here this visit (on top of what the server says is gone).
  const [gone, setGone] = useState<Set<string>>(new Set(cached?.goneIds ?? []));
  const [open, setOpen] = useState<Set<string>>(new Set(cachedPlace?.open ?? []));
  // The catch-up whose open themes and dial have been put back (once per catch-up).
  const placed = useRef<string | null>(cached?.id ?? null);
  // Scroll back to where you were only when coming back (Back, or a reload), not on a fresh visit.
  const scrollBack = useRef<number | null>(navType === 'POP' ? (cachedPlace?.y ?? null) : null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [tagNames, setTagNames] = useState<Record<string, string>>({});
  const [tagNote, setTagNote] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [showKept, setShowKept] = useState(false);
  /** Rows whose keep chance was tapped open to show what it's made of. */
  const [whyOpen, setWhyOpen] = useState<Set<string>>(() => new Set());
  const toggleWhy = (id: string) => setWhyOpen((o) => (o.has(id) ? new Set([...o].filter((x) => x !== id)) : new Set([...o, id])));
  // Pulled out of their theme with Keep: Clear skips them and they stay unread in the inbox.
  const [mine, setMine] = useState<Set<string>>(new Set());

  const load = useCallback(
    () =>
      api
        .catchUp()
        .then((r) => {
          lastAnswer = r;
          setCu(r.latest);
          setList(r.list);
          if (r.latest) {
            setGone(new Set(r.latest.goneIds));
            setMine(new Set(r.latest.keptIds ?? []));
            if (placed.current !== r.latest.id) {
              // First answer after a reload, or a new catch-up: put back what was open for it.
              placed.current = r.latest.id;
              const p = readPlace(r.latest.id);
              setOpen(new Set(p?.open ?? []));
              if (p?.level != null) setLevel(p.level);
              if (scrollBack.current === null && navType === 'POP' && p) scrollBack.current = p.y;
            }
          }
          setLevel((l) => l ?? r.latest?.startLevel ?? 2);
        })
        .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load the catch-up')),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Keep what's open, the dial and the scroll place for this catch-up, so coming back finds it as left.
  const cuId = cu?.id ?? null;
  const openKey = [...open].join(',');
  useEffect(() => {
    if (!cuId) return;
    const save = () => keepPlace(cuId, { open: [...open], level, y: window.scrollY });
    save();
    let t = 0;
    const onScroll = () => {
      window.clearTimeout(t);
      t = window.setTimeout(save, 200);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', save);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', save);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cuId, openKey, level]);

  // Once the themes are on screen, go back to where you were.
  useEffect(() => {
    const y = scrollBack.current;
    if (y === null || !cu || list === null) return;
    scrollBack.current = null;
    if (y > 0) window.requestAnimationFrame(() => window.scrollTo({ top: y }));
  }, [cu, list]);

  // While the PC is making the themes, look again every 20 seconds.
  const writing = cu && !cu.doneAt && (cu.status === 'waiting' || cu.status === 'working');
  useEffect(() => {
    if (!writing || !cu) return;
    const t = window.setInterval(() => {
      void api
        .catchUpOne(cu.id)
        .then((r) => {
          setCu((old) => (old && old.id === r.id ? { ...r } : old));
          setGone((g) => new Set([...g, ...r.goneIds]));
        })
        .catch(() => undefined);
    }, 20_000);
    return () => window.clearInterval(t);
  }, [writing, cu?.id]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const lv: CatchUpLevel = level ?? 2;
  const firstIds = useMemo(() => new Set((cu?.first ?? []).map((f) => f.id)), [cu]);
  const infoIds = useMemo(() => new Set(cu?.infoIds ?? []), [cu]);
  /** Information, which should still be worth reading in a month: Clear leaves it, except in the Probably skip pile. */
  const isInfo = (i: CatchUpItem) => infoIds.has(i.id) && !i.skip;
  /** In today's skim pile: taken in at this level, and not kept by you, picked out at the top or information. */
  const skims = (i: CatchUpItem) => takesIn(i, lv) && !mine.has(i.id) && !firstIds.has(i.id) && !isInfo(i);
  /** Why it stays in the inbox. */
  const staysWhy = (i: CatchUpItem): keyof typeof KEEP_COUNT => (firstIds.has(i.id) ? 'first' : mine.has(i.id) ? 'mine' : i.keep && !takesIn(i, lv) ? i.keep : isInfo(i) ? 'info' : 'deep');
  const byId = useMemo(() => new Map((cu?.items ?? []).map((i) => [i.id, i])), [cu]);
  const live = (cu?.items ?? []).filter((i) => !gone.has(i.id));
  const first = (cu?.first ?? []).map((f) => ({ ...f, item: live.find((i) => i.id === f.id) })).filter((f): f is typeof f & { item: CatchUpItem } => !!f.item);
  const inAtLevel = (cu?.items ?? []).filter(skims);
  const left = inAtLevel.filter((i) => !gone.has(i.id));
  const kept = live.filter((i) => !skims(i));
  const skipPile = left.filter((i) => i.skip);
  // Settings > Reviews: clear the Probably skip pile as Not interested (teaches the app), or as plain read.
  const skipNi = cu?.skipPile !== false;
  const clearedNow = inAtLevel.length - left.length;

  const themes = useMemo(() => {
    if (!cu) return [];
    return cu.themes
      .map((t) => {
        const items = t.itemIds.map((id) => byId.get(id)).filter((i): i is CatchUpItem => !!i && !gone.has(i.id) && !i.skip);
        const grey = items.filter((i) => !skims(i));
        return { ...t, clear: items.filter(skims), info: grey.filter((i) => staysWhy(i) === 'info'), grey: grey.filter((i) => staysWhy(i) !== 'info') };
      })
      .filter((t) => t.clear.length > 0 || t.info.length > 0 || t.grey.some((i) => mine.has(i.id)))
      .sort((a, b) => Number(a.fromCategory) - Number(b.fromCategory) || b.clear.length - a.clear.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cu, byId, gone, lv, mine, firstIds, infoIds]);

  /** Keep: pull one article out of its theme so Clear skips it, or put it back. */
  async function keep(id: string, on: boolean) {
    if (!cu) return;
    const before = mine;
    setMine((m) => {
      const n = new Set(m);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
    try {
      const r = await api.catchUpKeep(cu.id, id, on);
      setMine(new Set(r.keptIds));
    } catch (err) {
      setMine(before);
      setError(err instanceof Error ? err.message : 'Could not keep it');
    }
  }

  /** Skip one picked out at the top: back to its theme, where Clear takes it. */
  async function skipFirst(id: string) {
    if (!cu) return;
    try {
      const r = await api.catchUpSkipFirst(cu.id, id);
      setCu((c) => (c ? { ...c, first: r.first } : c));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not skip it');
    }
  }

  async function clear(ids: string[], label: string, notInterested = false) {
    if (!cu || ids.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await api.catchUpClear(cu.id, ids, notInterested);
      const next = new Set([...gone, ...ids]);
      setGone(next);
      setToast({ text: label, ids });
      const stillLeft = inAtLevel.filter((i) => !next.has(i.id)).length;
      if (stillLeft === 0) void api.catchUpDone(cu.id).then((r) => setCu((c) => (c ? { ...c, doneAt: r.doneAt } : c)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear them');
    } finally {
      setBusy(false);
    }
  }

  async function undo(t: Toast) {
    if (!cu) return;
    setToast(null);
    try {
      if (t.done) await api.catchUpUndone(cu.id);
      else await api.catchUpUnclear(cu.id, t.ids);
    } catch (err) {
      // They are still cleared, so don't show them as back.
      setError(err instanceof Error ? err.message : 'Could not undo');
      return;
    }
    if (t.done) {
      setCu((c) => (c ? { ...c, doneAt: null } : c));
      return;
    }
    setGone((g) => new Set([...g].filter((id) => !t.ids.includes(id))));
    setCu((c) => (c ? { ...c, doneAt: null } : c));
  }

  /** Done: closes the catch-up; anything not cleared stays unread in the inbox. */
  async function finish() {
    if (!cu) return;
    setBusy(true);
    try {
      const r = await api.catchUpDone(cu.id);
      setCu((c) => (c ? { ...c, doneAt: r.doneAt } : c));
      setToast({ text: `Done. ${plural(left.length, 'item')} left in your inbox`, ids: [], done: true });
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not finish it');
    } finally {
      setBusy(false);
    }
  }

  async function answerSource(sourceId: string, name: string, keep: boolean) {
    if (!cu) return;
    try {
      const r = await api.catchUpSource(cu.id, sourceId, keep);
      setCu(r.catchUp);
      setTagNote(keep ? `${name} will always stay in your inbox. Change it on its source page.` : `Okay, ${name} stays as it is and won’t be suggested again.`);
    } catch (err) {
      setTagNote(err instanceof Error ? err.message : 'Could not save that');
    }
  }

  async function answerTag(key: string, tag: string | null) {
    try {
      const r = await api.catchUpThemeTag(key, tag);
      setTagNote(tag ? `Tagged ${plural(r.tagged, 'article')} “${tag}”.` : 'Okay, it won’t be suggested again.');
      setCu((c) => (c ? { ...c, tagSuggestions: c.tagSuggestions.filter((x) => x.key !== key) } : c));
    } catch (err) {
      setTagNote(err instanceof Error ? err.message : 'Could not save that');
    }
  }

  /** Clear all: every theme still showing, and the Probably skip pile (as Not interested). */
  async function clearAll() {
    const plain = themes.flatMap((t) => t.clear.map((i) => i.id));
    const skips = skipPile.map((i) => i.id);
    if (!cu) return;
    setBusy(true);
    try {
      if (skips.length) await api.catchUpClear(cu.id, skips, skipNi);
      if (plain.length) await api.catchUpClear(cu.id, plain);
      const all = [...plain, ...skips];
      setGone((g) => new Set([...g, ...all]));
      setToast({ text: `${plural(all.length, 'item')} cleared`, ids: all });
      void api.catchUpDone(cu.id).then((r) => setCu((c) => (c ? { ...c, doneAt: r.doneAt } : c)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear them');
    } finally {
      setBusy(false);
    }
  }

  async function build(scope: 'since' | 'all') {
    setPicking(false);
    setBuilding(true);
    setError(null);
    try {
      await api.buildCatchUp(scope);
      setLevel(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build one');
    } finally {
      setBuilding(false);
    }
  }

  const r = settings?.reviews;
  const tabs = r && (r.weekly || r.monthly);
  const header = (
    <header className="topbar">
      <div className="topbar__titles">
        <h1>Catch-up</h1>
        <span className="topbar__eyebrow">{cu ? (cu.fromAt > 0 ? `Since ${shortTime(cu.fromAt)}` : 'Whole inbox') : ''}</span>
      </div>
      <div className="rv-top">
        {tabs && (
          <div className="segmented segmented--small" role="group" aria-label="Day, week or month">
            <button aria-pressed className="rv-pick">
              Day
            </button>
            {r.weekly && (
              <button aria-pressed={false} className="rv-pick" onClick={() => navigate('/review/week')}>
                Week
              </button>
            )}
            {r.monthly && (
              <button aria-pressed={false} className="rv-pick" onClick={() => navigate('/review/month')}>
                Month
              </button>
            )}
          </div>
        )}
        <div className="cu-build">
          <button className="btn btn--ghost btn--small" disabled={building} aria-expanded={picking} onClick={() => setPicking((p) => !p)}>
            {building ? 'Building…' : 'Catch up now'}
          </button>
          {picking && (
            <div className="cu-build__menu" role="menu">
              <button role="menuitem" onClick={() => void build('all')}>
                <b>Everything unread</b>
                <span>All unread posts in your inbox (newest 400)</span>
              </button>
              <button role="menuitem" onClick={() => void build('since')}>
                <b>Since last catch-up</b>
                <span>Only what came in since the last one you finished</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );

  const past = (list ?? []).filter((x) => x.id !== cu?.id);
  const pastList = past.length > 0 && (
    <section className="rv-sec">
      <h2 className="rv-h">
        <span>Earlier catch-ups</span>
      </h2>
      <ul className="rv-past">
        {past.map((x) => (
          <li key={x.id}>
            <span>
              {shortTime(x.builtAt)} · {plural(x.total, 'item')}
            </span>
            <span className="rv-past__state">{x.cleared} cleared</span>
          </li>
        ))}
      </ul>
    </section>
  );

  const toastEl = toast && (
    <div className="toast" role="status">
      {toast.text}
      <button className="toast__undo" onClick={() => void undo(toast)}>
        Undo
      </button>
    </div>
  );

  if (error && !cu) {
    return (
      <div className="page">
        {header}
        <div className="error">{error}</div>
      </div>
    );
  }
  if (list === null) {
    return (
      <div className="page">
        {header}
        <div className="spinner">Loading…</div>
      </div>
    );
  }

  const nextText = r?.catchUp.on
    ? `The next one is built at ${hourText(r.catchUp.hour)} when ${r.catchUp.minNew} or more have come in${
        r.catchUp.afterBreak > 0 ? `, or after ${r.catchUp.breakHours} hours away with ${r.catchUp.afterBreak} or more` : ''
      }.`
    : 'The morning catch-up is off in Settings › Reviews. Catch up now makes one any time.';

  // Nothing to do: none yet, finished, or nothing left at this level.
  if (!cu || cu.doneAt || left.length === 0) {
    const cleared = cu ? cu.items.filter((i) => gone.has(i.id)).length : 0;
    // Information left behind is counted rather than listed: there can be a lot of it.
    const toRead = kept.filter((i) => staysWhy(i) !== 'info');
    return (
      <div className="page">
        {header}
        <div className="rv rv-caught">
          <div className="empty">
            <h2>{!cu ? 'No catch-up yet' : left.length > 0 ? 'Done' : 'All clear'}</h2>
            {cu && cleared > 0 && <p>{plural(cleared, 'item')} from this catch-up cleared or read.</p>}
            {cu?.doneAt && left.length > 0 && (
              <p>
                <Link to="/">{plural(left.length, 'item')} you didn't clear</Link> {left.length === 1 ? 'is' : 'are'} still unread in your inbox.
              </p>
            )}
            {toRead.length > 0 && <p>{plural(toRead.length, 'article')} waiting in your inbox to read:</p>}
            {toRead.length > 0 && <KeptList items={toRead} mine={mine} info={infoIds} />}
            {kept.length > toRead.length && (
              <p>
                {plural(kept.length - toRead.length, 'information article')} {kept.length - toRead.length === 1 ? 'is' : 'are'} still unread there too.
              </p>
            )}
            <p>{nextText}</p>
          </div>
          {pastList}
        </div>
        {toastEl}
      </div>
    );
  }

  const keptWhy = new Map<keyof typeof KEEP_COUNT, number>();
  for (const i of kept) {
    const why = staysWhy(i);
    keptWhy.set(why, (keptWhy.get(why) ?? 0) + 1);
  }
  const skipWhy = new Map<NonNullable<CatchUpItem['skip']>, number>();
  for (const i of skipPile) skipWhy.set(i.skip!, (skipWhy.get(i.skip!) ?? 0) + 1);
  const pct = inAtLevel.length ? (clearedNow / inAtLevel.length) * 100 : 0;

  return (
    <div className="page">
      {header}
      <div className="rv cu">
        {error && <div className="error">{error}</div>}
        <section className="rv-sec">
          {cu.overview ? (
            <>
              <p className="rv-lede">{cu.overview}</p>
              {cu.model && <span className="rv-by">Written by {cu.model} from the summaries</span>}
            </>
          ) : writing ? (
            <div className="rv-status">The PC is grouping these into themes and writing an overview. For now they are grouped by category.</div>
          ) : cu.status === 'failed' ? (
            <div className="rv-status rv-status--bad">
              <span>The PC couldn't make themes{cu.error ? ` (${cu.error})` : ''}, so these are grouped by category.</span>
              <button className="btn btn--small" onClick={() => void api.catchUpRetry(cu.id).then(load)}>
                Try again
              </button>
            </div>
          ) : null}

        </section>

        {first.length > 0 && (
          <section className="rv-sec">
            <h2 className="rv-h">
              <span>Worth reading first</span>
              <small>Clear leaves these in your inbox</small>
            </h2>
            <ul className="cu-rows cu-first">
              {first.map(({ item: i, why }) => (
                <li key={i.id} className="cu-rows__row">
                  <button className="cu-keep" title="Not this one: it goes back to its theme, where Clear takes it" onClick={() => void skipFirst(i.id)}>
                    Skip
                  </button>
                  <Link to={`/item/${i.id}`} onClick={() => setOpenedFrom('catch-up-first')}>
                    {i.subject}
                  </Link>
                  {i.line && <p>{i.line}</p>}
                  <span className="cu-rows__meta">
                    {i.sourceName ?? ''} · {shortTime(i.receivedAt)} · {why}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="rv-sec">
          <div className="cu-prog" aria-label={`${clearedNow} of ${inAtLevel.length} cleared`}>
            <i style={{ width: `${pct}%` }} />
          </div>
          <div className="cu-legend">
            <span>{clearedNow} cleared</span>
            <span>{left.length} left</span>
            <button className="cu-level" onClick={() => document.getElementById('cu-dial')?.scrollIntoView({ block: 'center', behavior: 'smooth' })}>
              {CATCH_UP_LEVELS.find((x) => x.level === lv)?.label} · change
            </button>
          </div>

          {kept.length > 0 && (
            <div className="cu-kept">
              <b>{plural(kept.length, 'item')} kept in your inbox for reading.</b>{' '}
              {[...keptWhy].map(([why, n]) => KEEP_COUNT[why](n)).join(', ')}.{' '}
              <button className="cu-see" aria-expanded={showKept} onClick={() => setShowKept((v) => !v)}>
                {showKept ? 'Hide them' : 'See them'}
              </button>
              {showKept && <KeptList items={kept.filter((i) => !firstIds.has(i.id))} mine={mine} info={infoIds} />}
            </div>
          )}
        </section>

        <section className="rv-sec">
          <h2 className="rv-h">
            <span>Themes</span>
            <small>Keep the few worth reading, then Clear marks the rest read</small>
          </h2>
          {themes.map((t) => {
            const isOpen = open.has(t.id);
            const stories = new Map<string, { title: string; n: number }>();
            for (const i of [...t.clear, ...t.info, ...t.grey])
              if (i.storyId) stories.set(i.storyId, { title: i.storyTitle ?? 'Story', n: (stories.get(i.storyId)?.n ?? 0) + 1 });
            const storyRows = [...stories].filter(([, s]) => s.n >= 2);
            const loose = t.clear.filter((i) => !i.storyId || !storyRows.some(([sid]) => sid === i.storyId));
            return (
              <article key={t.id} id={`theme-${t.id}`} className="cu-theme">
                <div className="cu-theme__hd">
                  <h3>{t.name}</h3>
                  {t.fromCategory && <span className="chip">your category</span>}
                  <span className="cu-theme__n">{t.clear.length}</span>
                </div>
                {t.gist && <p className="cu-theme__gist">{t.gist}</p>}
                {!isOpen && (
                  <>
                    {storyRows.slice(0, 3).map(([sid, s]) => (
                      <div key={sid} className="cu-story">
                        <b>{s.title}</b> <span className="chip">Story · {s.n}</span>
                      </div>
                    ))}
                    <ul className="cu-heads">
                      {loose.slice(0, 3).map((i) => (
                        <li key={i.id} className="cu-heads__row">
                          <span className="cu-heads__t">
                            {i.subject}
                            {i.sourceName && <span> · {i.sourceName}</span>}
                          </span>
                          <Chance item={i} open={whyOpen.has(i.id)} onToggle={() => toggleWhy(i.id)} />
                          <button className="cu-keep" aria-pressed={false} title="Keep it to read: Clear skips it and it stays in your inbox" onClick={() => void keep(i.id, true)}>
                            Keep
                          </button>
                          {whyOpen.has(i.id) && <ChanceWhy item={i} />}
                        </li>
                      ))}
                      {loose.length > 3 && <li className="cu-more">+{loose.length - 3} more</li>}
                    </ul>
                    {t.info.length > 0 && (
                      <div className="cu-grey">
                        <span>
                          {plural(t.info.length, 'information article')} {t.info.length === 1 ? 'stays' : 'stay'} unread in your inbox
                        </span>
                        <button
                          className="cu-keep"
                          disabled={busy}
                          title="Clear these as well"
                          onClick={() => void clear(t.info.map((i) => i.id), `${plural(t.info.length, 'information article')} cleared from ${t.name}`)}
                        >
                          Clear too
                        </button>
                      </div>
                    )}
                    {t.grey.map((i) => (
                      <div key={i.id} className={mine.has(i.id) ? 'cu-grey cu-grey--mine' : 'cu-grey'}>
                        <span>
                          {i.subject} · {firstIds.has(i.id) ? 'picked out above, ' : mine.has(i.id) ? 'kept by you, ' : i.keep ? `${KEEP_LABEL[i.keep]}, ` : ''}in your inbox, not cleared
                        </span>
                        {mine.has(i.id) && (
                          <button className="cu-keep" aria-pressed={true} title="Put it back in the theme so Clear takes it" onClick={() => void keep(i.id, false)}>
                            Kept
                          </button>
                        )}
                      </div>
                    ))}
                  </>
                )}
                {isOpen && (
                  <ul className="cu-rows">
                    {[...t.clear, ...t.info, ...t.grey].map((i) => (
                      <li key={i.id} className={skims(i) ? 'cu-rows__row' : mine.has(i.id) ? 'cu-rows__row cu-rows--mine' : 'cu-rows__row cu-rows--grey'}>
                        {(skims(i) || mine.has(i.id)) && (
                          <button
                            className="cu-keep"
                            aria-pressed={mine.has(i.id)}
                            title={mine.has(i.id) ? 'Put it back in the theme so Clear takes it' : 'Keep it to read: Clear skips it and it stays in your inbox'}
                            onClick={() => void keep(i.id, !mine.has(i.id))}
                          >
                            {mine.has(i.id) ? 'Kept' : 'Keep'}
                          </button>
                        )}
                        <Chance item={i} open={whyOpen.has(i.id)} onToggle={() => toggleWhy(i.id)} />
                        <Link to={`/item/${i.id}`}>{i.subject}</Link>
                        {i.line && <p>{i.line}</p>}
                        <span className="cu-rows__meta">
                          {i.sourceName ?? ''} · {shortTime(i.receivedAt)}
                          {i.storyTitle ? ` · ${i.storyTitle}` : ''}
                          {!skims(i) && ` · stays in your inbox${firstIds.has(i.id) ? ' (picked out above)' : mine.has(i.id) ? ' (kept by you)' : isInfo(i) ? ' (information)' : i.keep ? ` (${KEEP_LABEL[i.keep]})` : ''}`}
                        </span>
                        {whyOpen.has(i.id) && <ChanceWhy item={i} />}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="cu-theme__acts">
                  {t.clear.length > 0 && (
                    <button className="btn btn--small" disabled={busy} onClick={() => void clear(t.clear.map((i) => i.id), `${plural(t.clear.length, 'item')} cleared from ${t.name}`)}>
                      Clear {t.clear.length}
                    </button>
                  )}
                  <button
                    className="btn btn--ghost btn--small"
                    onClick={() => setOpen((o) => (o.has(t.id) ? new Set([...o].filter((x) => x !== t.id)) : new Set([...o, t.id])))}
                  >
                    {isOpen ? 'Show less' : 'See all'}
                  </button>
                </div>
              </article>
            );
          })}
        </section>

        {skipPile.length > 0 && (
          <section className="rv-sec">
            <h2 className="rv-h">
              <span>Probably skip · {skipPile.length}</span>
            </h2>
            <div className="cu-skip">
              {[...skipWhy].map(([why, n]) => (
                <span key={why}>{SKIP_LABEL[why](n)}</span>
              ))}
              <div className="inline">
                <button className="btn btn--small" disabled={busy} onClick={() => void clear(skipPile.map((i) => i.id), skipNi ? `${skipPile.length} marked Not interested` : `${skipPile.length} cleared`, skipNi)}>
                  Clear {skipPile.length}
                  {skipNi ? ' as Not interested' : ''}
                </button>
                <button
                  className="btn btn--ghost btn--small"
                  onClick={() => setOpen((o) => (o.has('skip') ? new Set([...o].filter((x) => x !== 'skip')) : new Set([...o, 'skip'])))}
                >
                  {open.has('skip') ? 'Hide them' : 'Show them'}
                </button>
              </div>
              {open.has('skip') && (
                <ul className="cu-rows">
                  {skipPile.map((i) => (
                    <li key={i.id}>
                      <Link to={`/item/${i.id}`}>{i.subject}</Link>
                      <span className="cu-rows__meta">{i.sourceName ?? ''}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}
        <section className="rv-sec">
          <div className="cu-dial" id="cu-dial">
            <div className="cu-dial__top">
              <b>How much to catch</b>
              <span>
                {inAtLevel.length} of {cu.items.length}
              </span>
            </div>
            <div className="segmented" role="radiogroup" aria-label="How much to catch">
              {CATCH_UP_LEVELS.map((x) => (
                <button key={x.level} role="radio" aria-checked={lv === x.level} aria-pressed={lv === x.level} onClick={() => setLevel(x.level)}>
                  {x.label}
                </button>
              ))}
            </div>
            <span className="hint">{CATCH_UP_LEVELS.find((x) => x.level === lv)?.text}</span>
          </div>
        </section>

        {(cu.tagSuggestions.length > 0 || (cu.sourceSuggestions?.length ?? 0) > 0 || tagNote) && (
          <section className="rv-sec">
            {(cu.sourceSuggestions ?? []).map((sg) => (
              <div key={sg.sourceId} className="cu-suggest">
                <span>
                  You {[sg.kept > 0 && `kept ${plural(sg.kept, 'article')}`, sg.read > 0 && `read ${plural(sg.read, 'article')} in full`].filter(Boolean).join(' and ')} from{' '}
                  <b>{sg.name}</b> that were in themes lately. Always keep it in your inbox, out of the catch-up?
                </span>
                <div className="inline">
                  <button className="btn btn--primary btn--small" onClick={() => void answerSource(sg.sourceId, sg.name, true)}>
                    Always keep
                  </button>
                  <button className="btn btn--ghost btn--small" onClick={() => void answerSource(sg.sourceId, sg.name, false)}>
                    No thanks
                  </button>
                </div>
              </div>
            ))}
            {cu.tagSuggestions.map((sg) => {
              const name = tagNames[sg.key] ?? sg.tag;
              return (
                <div key={sg.key} className="cu-suggest">
                  <span>
                    <b>{sg.name}</b> came up on {sg.mornings} mornings ({plural(sg.items, 'article')}). Make it a tag on all of them?
                  </span>
                  <input
                    id={`cu-tag-${sg.key}`}
                    className="input"
                    aria-label="Tag name"
                    value={name}
                    maxLength={40}
                    onChange={(e) => setTagNames((m) => ({ ...m, [sg.key]: e.target.value }))}
                  />
                  <div className="inline">
                    <button className="btn btn--primary btn--small" disabled={!name.trim()} onClick={() => void answerTag(sg.key, name.trim())}>
                      Make it a tag
                    </button>
                    <button className="btn btn--ghost btn--small" onClick={() => void answerTag(sg.key, null)}>
                      No thanks
                    </button>
                  </div>
                </div>
              );
            })}
            {tagNote && <span className="hint">{tagNote}</span>}
          </section>
        )}

        {pastList}
      </div>
      <div className="cu-bar">
        <span>{plural(left.length, 'item')} left to skim</span>
        <div className="inline">
          <button className="btn btn--ghost btn--small" disabled={busy} title="Close the catch-up; what you didn't clear stays in your inbox" onClick={() => void finish()}>
            Done
          </button>
          <button className="btn btn--primary btn--small" disabled={busy} onClick={() => void clearAll()}>
            Clear all {left.length}
          </button>
        </div>
      </div>
      {toastEl}
    </div>
  );
}

/** /review/day/:id/:themeId — one morning's theme, from an article's theme chip: everything grouped under it, read or not. */
export function CatchUpThemePage() {
  const { id = '', themeId = '' } = useParams();
  const [cu, setCu] = useState<CatchUp | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .catchUpOne(id)
      .then(setCu)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load it'));
  }, [id]);
  const theme = cu?.themes.find((t) => t.id === themeId) ?? null;
  const byId = new Map((cu?.items ?? []).map((i) => [i.id, i]));
  const gone = new Set(cu?.goneIds ?? []);
  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar__titles">
          <h1>{theme?.name ?? 'Catch-up theme'}</h1>
          <span className="topbar__eyebrow">{cu ? `Morning catch-up, ${shortTime(cu.builtAt)}` : ''}</span>
        </div>
      </header>
      <div className="rv cu">
        {error && <div className="error">{error}</div>}
        {!cu && !error && <div className="spinner">Loading…</div>}
        {cu && !theme && <div className="empty">That theme is no longer there.</div>}
        {theme && (
          <section className="rv-sec">
            {theme.gist && <p className="cu-theme__gist">{theme.gist}</p>}
            <ul className="cu-rows">
              {theme.itemIds
                .map((x) => byId.get(x))
                .filter((i): i is CatchUpItem => !!i)
                .map((i) => (
                  <li key={i.id}>
                    <Link to={`/item/${i.id}`}>{i.subject}</Link>
                    {i.line && <p>{i.line}</p>}
                    <span className="cu-rows__meta">
                      {i.sourceName ?? ''} · {shortTime(i.receivedAt)} · {gone.has(i.id) ? 'read or cleared' : 'unread'}
                    </span>
                  </li>
                ))}
            </ul>
            {!cu?.doneAt && (
              <Link className="btn btn--small" to="/review/day">
                Open the catch-up
              </Link>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
