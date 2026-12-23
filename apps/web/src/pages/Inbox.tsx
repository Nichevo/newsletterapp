import { SavedTabs } from './Highlights';
import type { CatchUpBanner, ItemListResponse, KeyGroup, ItemSummary, ItemView, Me, SavedFilter, Source } from '@newsletterapp/shared';
import { FILE_FILTERS, KEY_GROUPS, KEY_KINDS } from '@newsletterapp/shared';
import { useGlanceTracker } from '../glance';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { rememberList } from '../readingList';
import { api, isPhone } from '../api';
import { UNDO_SHOW_MS, takeDeleted } from '../deleted';
import type { Counts } from '../App';
import { DensityToggle, useDensity, useViewOptions } from '../components/DensityToggle';
import { keysShown, kindDot } from '../keySentences';
import { FilterBar, type Filters } from '../components/FilterBar';
import { ItemRow, type RowGroup, type SwipeAction } from '../components/ItemRow';
import { ExpiringStrip, type ExpiryDone } from '../components/Expiry';
import { inboxPlace, setOpenedFrom } from '../openedFrom';
import { BackAgainStrip, BringBackLine, BringBackSheet, savedToastText } from '../components/BringBack';
import { getSwipeReadSide, setViewOptions } from '../prefs';
import { todayLabel } from '../format';
import { IconPlus, IconRefresh, IconSearch, IconSparkle } from '../icons';
import { AlertsButton } from '../components/AlertsButton';
import { TrialViewBar, TrialViews, getTrialView, setTrialView, type TrialActions, type TrialView } from '../components/TrialViews';

/** Trial views show this many at once (the list pages 50 at a time). */
const TRIAL_PAGE = 150;

const VIEWS: ItemView[] = ['inbox', 'unread', 'saved', 'interesting', 'likely', 'unlikely', 'adverts', 'archived'];

/** The inbox, or one of the Saved screens (Saved for later, Interesting), which show a fixed view. */
type Mode = 'inbox' | 'saved' | 'interesting';

/** The filter bar choices are remembered per screen on this device. */
function storageKey(mode: Mode) {
  return `filters:${mode}`;
}

function loadFilters(mode: Mode): Filters {
  const fallback: Filters = { view: mode === 'inbox' ? 'inbox' : mode, sort: 'newest', source: null, category: null, kind: null };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(mode)) ?? 'null') as Partial<Filters> | null;
    if (!saved) return fallback;
    return {
      view: mode !== 'inbox' ? mode : VIEWS.includes(saved.view as ItemView) ? (saved.view as ItemView) : fallback.view,
      sort: saved.sort === 'oldest' || saved.sort === 'top' || (saved.sort === 'key' && mode === 'inbox') ? saved.sort : 'newest',
      source: typeof saved.source === 'string' ? saved.source : null,
      category: typeof saved.category === 'string' ? saved.category : null,
      kind: typeof saved.kind === 'string' ? saved.kind : null,
      lean: typeof saved.lean === 'string' ? saved.lean : null,
      estab: typeof saved.estab === 'string' ? saved.estab : null,
    };
  } catch {
    return fallback;
  }
}

function saveFilters(mode: Mode, filters: Filters) {
  try {
    localStorage.setItem(storageKey(mode), JSON.stringify(filters));
  } catch {
    // Storage can be unavailable (private browsing); the filters just won't be remembered.
  }
}

export function InboxPage({
  mode,
  me,
  counts,
  onChanged,
}: {
  mode: Mode;
  me: Me;
  counts: Counts;
  onChanged: () => void;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filters, setFilters] = useState<Filters>(() => {
    // A link like /?source=<id> (from Settings) opens the inbox on that source.
    const linked = searchParams.get('source');
    const stored = loadFilters(mode);
    const linkedView = VIEWS.find((v) => v === searchParams.get('view'));
    if (linked) return { ...stored, view: linkedView ?? (mode === 'inbox' ? 'inbox' : mode), source: linked, category: null, kind: null };
    // /?kind=pdf (from a file's type tag in the reader) opens the inbox on that type of file.
    const linkedKind = searchParams.get('kind');
    if (linkedKind && (FILE_FILTERS as readonly string[]).includes(linkedKind))
      return { view: mode === 'inbox' ? 'inbox' : mode, sort: stored.sort, source: null, category: null, kind: linkedKind };
    return stored;
  });
  const [items, setItems] = useState<ItemSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Morning catch-up waiting (Review > Day), unless put off on this device.
  const [catchUp, setCatchUp] = useState<CatchUpBanner | null>(null);
  useEffect(() => {
    if (mode !== 'inbox' || !me.reviewsOn) return;
    let put = '';
    try {
      put = localStorage.getItem('catchup:notNow') ?? '';
    } catch {
      // storage blocked: always show it
    }
    api
      .catchUpBanner()
      .then((r) => setCatchUp(r.banner && r.banner.id !== put ? r.banner : null))
      .catch(() => undefined);
  }, [mode, me.reviewsOn]);
  const [sources, setSources] = useState<Source[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [savedFilters, setSavedFilters] = useState<SavedFilter[] | null>(null);
  async function storeFilters(list: SavedFilter[]) {
    const before = savedFilters;
    setSavedFilters(list);
    try {
      setSavedFilters((await api.saveSettings({ savedFilters: list })).savedFilters);
    } catch {
      setSavedFilters(before);
    }
  }
  const [aiPaused, setAiPaused] = useState<string | null>(null);
  const [listCounts, setListCounts] = useState<ItemListResponse['counts'] | null>(null);
  // Sources with items in the chosen category, kept while a source is then picked so the others stay on offer.
  const [catSources, setCatSources] = useState<{ category: string; ids: string[] } | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void; action?: { label: string; run: () => void } } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  function showToast(text: string, undo?: () => void, ms = 6000, action?: { label: string; run: () => void }) {
    window.clearTimeout(toastTimer.current);
    setToast({ text, undo, action });
    toastTimer.current = window.setTimeout(() => setToast(null), ms);
  }
  useGlanceTracker(true);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  // Back from the reader after Delete: offer Undo for a few seconds.
  useEffect(() => {
    const d = takeDeleted();
    if (!d) return;
    showToast(
      `Deleted “${d.title.length > 40 ? `${d.title.slice(0, 40)}…` : d.title}”`,
      () => {
        setToast(null);
        api
          .undeleteItem(d.id)
          .then(() => {
            onChanged();
            void load(false);
          })
          .catch((err: unknown) => showToast(err instanceof Error ? err.message : 'Could not undo'));
      },
      UNDO_SHOW_MS,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Key sentences under the rows: switched from the top bar, not in Compact view.
  const viewOpts = useViewOptions();
  const density = useDensity();
  const wantKeys = viewOpts.inboxKeys && keysShown() && density !== 'compact';
  // Trial views (Web, Lines, Front page...): inbox only, chosen on this device. They load more at once, with key sentences.
  const [trialPick, setTrialPick] = useState<TrialView>(() => (mode === 'inbox' ? getTrialView() : 'list'));
  const trial: TrialView = mode === 'inbox' ? trialPick : 'list';
  function chooseTrial(v: TrialView) {
    setTrialView(v);
    setTrialPick(v);
  }

  // Only the latest request may fill the list: a slow answer for the filters you just left is dropped.
  const loadSeq = useRef(0);
  const load = useCallback(
    async (append: boolean, fresh = false) => {
      const seq = ++loadSeq.current;
      setLoading(true);
      setError(null);
      try {
        const res = await api.listItems({
          ...filters,
          cursor: append ? cursor : null,
          fresh,
          keys: wantKeys || trial !== 'list',
          limit: trial !== 'list' ? TRIAL_PAGE : undefined,
        });
        if (seq !== loadSeq.current) return;
        setItems((prev) => (append ? [...prev, ...res.items.filter((i) => !prev.some((p) => p.id === i.id))] : res.items));
        setCursor(res.nextCursor);
        if (!append) setListCounts(res.counts ?? null);
        if (!append && filters.category && res.categorySources) setCatSources({ category: filters.category, ids: res.categorySources });
      } catch (err) {
        if (seq === loadSeq.current) setError(err instanceof Error ? err.message : 'Could not load');
      } finally {
        if (seq === loadSeq.current) setLoading(false);
      }
    },
    [filters, cursor, wantKeys, trial],
  );

  useEffect(() => {
    saveFilters(mode, filters);
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, wantKeys, trial === 'list']);

  useEffect(() => {
    if (searchParams.has('source') || searchParams.has('kind')) setSearchParams({}, { replace: true });
    api.sources().then(setSources).catch(() => undefined);
    api
      .settings()
      .then((s) => {
        setCategories(s.categories);
        setSavedFilters(s.savedFilters);
      })
      .catch(() => undefined);
    api
      .aiStatus()
      .then((s) => setAiPaused(s.paused ? (s.pauseReason ?? 'Paused') : null))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Items that arrived before quick summaries existed get them filled in, a few at a time.
  const needsBackfill = items.some((i) => i.wordCount === null);
  useEffect(() => {
    if (!needsBackfill) return;
    let cancelled = false;
    void (async () => {
      for (let round = 0; round < 40 && !cancelled; round++) {
        const res = await api.quickBackfill().catch(() => null);
        if (!res || res.remaining === 0 || res.done === 0) break;
      }
      if (!cancelled) void load(false);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsBackfill]);

  useEffect(() => {
    rememberList(items.map((i) => i.id));
  }, [items]);
  useEffect(() => {
    setOpenedFrom(trial === 'list' ? inboxPlace(filters.view, filters.sort) : `trial-${trial}`);
  }, [filters.view, filters.sort, trial]);

  function patch(updated: ItemSummary) {
    // An answer to an action doesn't say where the row stood in the Key sort: it stays put.
    setItems((prev) => prev.map((i) => (i.id === updated.id ? { ...updated, key: i.key } : i)));
  }

  function remove(id: string) {
    setItems((prev) => prev.filter((i) => i.id !== id));
  }

  async function markRead(item: ItemSummary) {
    if (item.readAt) return;
    patch({ ...item, readAt: Date.now() });
    try {
      patch(await api.itemAction(item.id, 'read'));
      onChanged();
    } catch {
      patch(item);
    }
  }

  /** The long read swipe: marks it read as Not interested, with Undo (back to a plain read). */
  async function markNotInterested(item: ItemSummary) {
    const id = item.id;
    setToast(null);
    patch({ ...item, readAt: item.readAt ?? Date.now(), readVia: 'not_interested', notInterestedAt: Date.now() });
    try {
      patch(await api.itemAction(id, 'not_interested'));
      onChanged();
      showToast('Marked not interested', () => {
        setToast(null);
        api
          .itemAction(id, 'interested')
          .then(patch)
          .catch(() => showToast('Could not undo'));
      });
    } catch {
      patch(item);
      showToast('Could not mark it not interested');
    }
  }

  /** After a choice on an Expires tag: the row says so (or goes, when let go), with Undo. */
  function expiryDone(d: ExpiryDone) {
    const at = Math.max(0, items.findIndex((i) => i.id === d.item.id));
    if (d.item.status === 'inbox') patch(d.item);
    else remove(d.item.id);
    onChanged();
    showToast(
      d.text,
      d.undo
        ? () => {
            setToast(null);
            api
              .expiryAction(d.item.id, 'undo')
              .then((r) => {
                const item = r.item;
                // Let go and undone: back where it was in the list.
                if (item) setItems((prev) => [...prev.slice(0, at).filter((i) => i.id !== item.id), item, ...prev.slice(at).filter((i) => i.id !== item.id)]);
                onChanged();
              })
              .catch(() => showToast('Could not undo'));
          }
        : undefined,
    );
  }

  async function markUnread(item: ItemSummary) {
    if (!item.readAt) return;
    patch({ ...item, readAt: null });
    try {
      patch(await api.itemAction(item.id, 'unread'));
      onChanged();
    } catch {
      patch(item);
    }
  }

  /** Marks every loaded, unread item read, with an Undo that puts back exactly those. */
  async function markShownRead() {
    const ids = items.filter((i) => !i.readAt).map((i) => i.id);
    if (!ids.length) return;
    const before = items;
    const at = Date.now();
    setItems((prev) => prev.map((i) => (ids.includes(i.id) ? { ...i, readAt: at } : i)));
    try {
      await api.bulkRead({ ids, action: 'read' });
      onChanged();
      showToast(`Marked ${ids.length} read`, () => {
        setToast(null);
        setItems((prev) => prev.map((i) => (ids.includes(i.id) ? { ...i, readAt: null } : i)));
        api
          .bulkRead({ ids, action: 'unread' })
          .then(() => {
            onChanged();
            void load(false);
          })
          .catch(() => showToast('Could not undo'));
      });
      if (filters.view === 'unread') void load(false);
    } catch (err) {
      setItems(before);
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  }

  // The same news from several sources shows as one row: the first one in the list leads.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const rows = useMemo(() => groupSameNews(items, me.groupSameNews), [items, me.groupSameNews]);
  const keyUnread = items.filter((i) => i.key && !i.readAt).length;

  /** Marks a whole same-news group read, with Undo. */
  function markGroupRead(group: ItemSummary[]) {
    return markManyRead(group, () => api.event(group[0]!.id, { type: 'story_link', device: isPhone() }));
  }

  /** Marks these items read together, with Undo (trial views' group buttons and same-news groups). */
  async function markManyRead(group: ItemSummary[], after?: () => void) {
    const ids = group.filter((i) => !i.readAt).map((i) => i.id);
    if (!ids.length) return;
    const at = Date.now();
    setItems((prev) => prev.map((i) => (ids.includes(i.id) ? { ...i, readAt: at } : i)));
    try {
      await api.bulkRead({ ids, action: 'read' });
      after?.();
      onChanged();
      showToast(`Marked ${ids.length} read`, () => {
        setToast(null);
        setItems((prev) => prev.map((i) => (ids.includes(i.id) ? { ...i, readAt: null } : i)));
        api
          .bulkRead({ ids, action: 'unread' })
          .then(() => onChanged())
          .catch(() => showToast('Could not undo'));
      });
    } catch (err) {
      setItems((prev) => prev.map((i) => (ids.includes(i.id) ? { ...i, readAt: null } : i)));
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  }

  const trialActions: TrialActions = {
    read: (i) => void markRead(i),
    unread: (i) => void markUnread(i),
    notInterested: (i) => void markNotInterested(i),
    save: (i) => void toggleSave(i),
    readMany: (list) => void markManyRead(list),
  };

  const readSide = getSwipeReadSide();
  // On an item already read, the read swipe flips to Mark unread.
  const readAction = (item: ItemSummary): SwipeAction =>
    item.readAt
      ? { run: markUnread, label: 'Mark unread', kind: 'read' }
      : { run: markRead, label: 'Mark read', kind: 'read', long: { run: (i) => void markNotInterested(i), label: 'Not interested' } };
  const saveAction = (item: ItemSummary): SwipeAction => ({
    run: toggleSave,
    label: item.savedAt ? 'Remove from saved' : 'Save for later',
    kind: 'save',
    ...(item.interestingAt ? {} : { long: { run: (i: ItemSummary) => void starAndRead(i), label: 'Star, read' } }),
  });

  /** The long save swipe: stars it as Interesting and marks it read, with Undo. */
  async function starAndRead(item: ItemSummary) {
    const wasUnread = !item.readAt;
    setToast(null);
    patch({ ...item, interestingAt: Date.now(), readAt: item.readAt ?? Date.now() });
    try {
      await api.itemAction(item.id, 'interesting');
      patch(wasUnread ? await api.itemAction(item.id, 'read') : await api.item(item.id));
      onChanged();
      showToast('Starred as Interesting and marked read', () => {
        setToast(null);
        api
          .itemAction(item.id, 'uninteresting')
          .then(() => (wasUnread ? api.itemAction(item.id, 'unread') : api.item(item.id)))
          .then((i) => {
            patch(i);
            onChanged();
          })
          .catch(() => showToast('Could not undo'));
      });
    } catch {
      patch(item);
      showToast('Could not star it');
    }
  }

  // The Change sheet from the "Saved · back in 2 weeks" note.
  const [bbPick, setBbPick] = useState<ItemSummary | null>(null);
  async function pickBringBack(item: ItemSummary, dueAt: number | null) {
    setBbPick(null);
    try {
      const r = await api.setBringBack(item.id, dueAt);
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, bringBack: r.bringBack } : i)));
    } catch {
      showToast('Could not change the date');
    }
  }

  async function toggleSave(item: ItemSummary) {
    const action = item.savedAt ? 'unsave' : 'save';
    patch({ ...item, savedAt: item.savedAt ? null : Date.now() });
    try {
      const updated = await api.itemAction(item.id, action);
      if (mode === 'saved' && !updated.savedAt) remove(item.id);
      else patch(updated);
      onChanged();
      // Bring back later: say when it comes back, with Change for this one article.
      if (action === 'save')
        showToast(savedToastText('Saved', updated.bringBack), undefined, 6000, {
          label: 'Change',
          run: () => {
            setToast(null);
            setBbPick(updated);
          },
        });
    } catch {
      patch(item);
    }
  }

  async function bulk(sourceId: string, action: 'read-all' | 'archive-all') {
    const name = sources.find((s) => s.id === sourceId)?.name ?? 'this source';
    if (action === 'archive-all' && !window.confirm(`Archive every inbox issue from ${name}?`)) return;
    try {
      await api.sourceBulk(sourceId, action);
      onChanged();
      void load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  }

  const total = listCounts
    ? listCounts.shown
    : mode === 'saved'
      ? counts.saved
      : mode === 'interesting'
        ? counts.interesting
        : filters.view === 'unread'
        ? counts.unread
        : filters.view === 'inbox'
          ? counts.inbox
          : null;
  // Header: unread and shown for what the filters pick out (filtered figures come with the list).
  const unreadShown = listCounts ? listCounts.unread : mode === 'inbox' && (filters.view === 'inbox' || filters.view === 'unread') ? counts.unread : null;
  const eyebrow =
    mode === 'saved'
      ? `${counts.saved} saved for later`
      : mode === 'interesting'
        ? `${counts.interesting} marked interesting`
        : unreadShown !== null && total !== null
        ? filters.view === 'unread'
          ? `${unreadShown} unread`
          : `${unreadShown} unread · ${total} shown`
        : todayLabel();
  const unreadLoaded = items.filter((i) => !i.readAt).length;

  return (
    <div className={trial === 'list' ? 'page' : 'page page--wide'}>
      <header className="topbar topbar--inbox">
        <div className="topbar__titles">
          <span className="topbar__eyebrow">{eyebrow}</span>
          <h1>{mode === 'inbox' ? 'Inbox' : 'Saved'}</h1>
        </div>
        <div className="topbar__actions">
          {keysShown() && (
            <button
              className="iconbtn kstoggle"
              aria-pressed={viewOpts.inboxKeys}
              aria-label={viewOpts.inboxKeys ? 'Hide key sentences under the rows' : 'Show key sentences under the rows'}
              title={viewOpts.inboxKeys ? 'Key sentences shown · tap to hide' : 'Show key sentences under the rows'}
              onClick={() => setViewOptions({ inboxKeys: !viewOpts.inboxKeys })}
            >
              <span className="ksbar__swatch" aria-hidden="true">
                {KEY_KINDS.map((k) => (
                  <i key={k} style={{ background: kindDot(k) }} />
                ))}
              </span>
            </button>
          )}
          <DensityToggle />
          <button className="iconbtn" aria-label="Refresh" onClick={() => void load(false, true)}>
            <IconRefresh />
          </button>
          {mode === 'inbox' && <AlertsButton status={counts.status} problems={counts.problems} security={counts.security} />}
          <Link to="/search" className="iconbtn" aria-label="Search" title="Search">
            <IconSearch />
          </Link>
          <Link to="/ask" className="iconbtn" aria-label="Ask the AI" title="Ask the AI">
            <IconSparkle />
          </Link>
          <Link to="/add" className="iconbtn iconbtn--primary" aria-label="Add a newsletter, feed or website">
            <IconPlus />
          </Link>
        </div>
      </header>
      {mode !== 'inbox' && <SavedTabs current={mode} />}

      <FilterBar
        filters={filters}
        onChange={setFilters}
        sources={sources}
        categorySources={filters.category && catSources?.category === filters.category ? catSources.ids : null}
        categories={categories}
        count={total}
        fixedView={mode !== 'inbox'}
        onBulk={bulk}
        saved={mode === 'inbox' ? (savedFilters ?? undefined) : undefined}
        onSaved={mode === 'inbox' && savedFilters ? (list) => void storeFilters(list) : undefined}
      />

      {mode === 'inbox' && <TrialViewBar view={trial} onChange={chooseTrial} />}

      {mode === 'inbox' && counts.status.banner && counts.status.open > 0 && counts.status.top && (
        <Link to="/status" className={`notice notice--status notice--${counts.status.level}`}>
          <div className="notice__text">
            <span className="notice__title">
              {counts.status.open === 1
                ? `${counts.status.top.service}: ${counts.status.level === 'major' ? 'outage' : 'problem'}`
                : `${counts.status.open} services have problems`}
            </span>
            <span className="notice__sub">
              {counts.status.open === 1 ? counts.status.top.title : `Newest: ${counts.status.top.service}, ${counts.status.top.title}`}
            </span>
          </div>
          <span className="btn btn--small">Status</span>
        </Link>
      )}

      {mode === 'inbox' && counts.problems.open > 0 && counts.problems.top && (
        // Problems inside the app itself (a source not coming through, the PC helper offline...): each can be hidden on System status.
        <Link to="/status" className={`notice notice--status notice--${counts.problems.level === 'major' ? 'major' : 'minor'}`}>
          <div className="notice__text">
            <span className="notice__title">{counts.problems.open === 1 ? counts.problems.top.title : `${counts.problems.open} things in the app need a look`}</span>
            <span className="notice__sub">{counts.problems.open === 1 ? counts.problems.top.detail : `First: ${counts.problems.top.title}`}</span>
          </div>
          <span className="btn btn--small">Look</span>
        </Link>
      )}

      {mode === 'inbox' && counts.security.banner && counts.security.open > 0 && counts.security.top && (
        <Link to="/security" className={`notice notice--status notice--${counts.security.top.level === 'high' ? 'major' : 'minor'}`}>
          <div className="notice__text">
            <span className="notice__title">
              {counts.security.open > 1
                ? `${counts.security.open} breaches to deal with`
                : counts.security.top.level === 'watch'
                  ? `${counts.security.top.title}: a site you get mail from was breached`
                  : `${counts.security.top.who.replace(/^./, (c) => c.toUpperCase())} was in a breach`}
            </span>
            <span className="notice__sub">
              {counts.security.top.title}
              {counts.security.top.level === 'watch' ? ' · check whether you had an account' : ` · ${counts.security.top.leaked} leaked`}
              {counts.security.open > 1 ? ` · newest of ${counts.security.open}` : ''}
            </span>
          </div>
          <span className="btn btn--small">Security</span>
        </Link>
      )}

      {mode === 'inbox' && catchUp && (
        <div className="notice notice--teal-tint">
          <Link to="/review/day" className="notice__text" style={{ color: 'inherit', textDecoration: 'none' }}>
            <span className="notice__title">Morning catch-up: {catchUp.toSkim} to skim</span>
            <span className="notice__sub">
              Grouped into themes you can clear in one tap.{catchUp.kept > 0 ? ` ${catchUp.kept} likely reads stay here.` : ''}
            </span>
          </Link>
          <div className="inline" style={{ flex: 'none' }}>
            <button
              className="btn btn--ghost btn--small"
              onClick={() => {
                try {
                  localStorage.setItem('catchup:notNow', catchUp.id);
                } catch {
                  // storage blocked: it just shows again next time
                }
                setCatchUp(null);
              }}
            >
              Not now
            </button>
            <Link to="/review/day" className="btn btn--primary btn--small">
              Start
            </Link>
          </div>
        </div>
      )}

      {mode === 'inbox' && counts.pendingSenders > 0 && (
        <Link to="/senders" className="notice notice--amber">
          <div className="notice__text">
            <span className="notice__title">
              {counts.pendingSenders} new sender{counts.pendingSenders === 1 ? '' : 's'} waiting
            </span>
            <span className="notice__sub">Nothing reaches the inbox until you allow it</span>
          </div>
          <span className="btn btn--small" style={{ background: 'var(--amber-ink)', color: '#fff', borderColor: 'transparent' }}>
            Review
          </span>
        </Link>
      )}

      {mode === 'inbox' && aiPaused && (
        <Link to="/settings/ai" className="notice notice--amber">
          <div className="notice__text">
            <span className="notice__title">AI summaries paused</span>
            <span className="notice__sub">{aiPaused}. Quick summaries carry on.</span>
          </div>
          <span className="btn btn--small">Check</span>
        </Link>
      )}

      {error && <div className="error">{error}</div>}

      {mode === 'inbox' && <BackAgainStrip />}
      {mode === 'inbox' && <ExpiringStrip />}

      {trial !== 'list' && items.length > 0 && <TrialViews view={trial} items={items} actions={trialActions} />}

      <div className="list" hidden={trial !== 'list'}>
        {trial === 'list' && rows.map(({ item, others }, at) => {
          const row = (i: ItemSummary, nested = false, group?: RowGroup) => (
            <ItemRow
              key={i.id}
              item={i}
              nested={nested}
              group={group}
              onExpiry={expiryDone}
              left={readSide === 'left' ? readAction(i) : saveAction(i)}
              right={readSide === 'right' ? readAction(i) : saveAction(i)}
              below={
                mode !== 'inbox' && i.bringBack ? (
                  <BringBackLine
                    item={i}
                    onChange={(bringBack) => setItems((prev) => prev.map((x) => (x.id === i.id ? { ...x, bringBack } : x)))}
                  />
                ) : undefined
              }
            />
          );
          // The Key sort's short list comes in groups, and says where it ends.
          const before = rows[at - 1]?.item.key;
          const heading =
            item.key && item.key.group !== before?.group ? (
              <KeyHeading group={item.key.group} />
            ) : filters.sort === 'key' && !item.key && (at === 0 || before) ? (
              <KeyEnd found={at > 0} rest={Math.max(0, (listCounts ?? counts).unread - keyUnread)} />
            ) : null;
          if (others.length === 0)
            return (
              <Fragment key={item.id}>
                {heading}
                {row(item)}
              </Fragment>
            );
          const open = expanded.has(item.id);
          return (
            <Fragment key={item.id}>
              {heading}
              {row(item, false, {
                others,
                expanded: open,
                onToggle: () =>
                  setExpanded((prev) => {
                    const next = new Set(prev);
                    if (next.has(item.id)) next.delete(item.id);
                    else next.add(item.id);
                    return next;
                  }),
                onMarkAll: () => void markGroupRead([item, ...others]),
              })}
              {open && others.map((o) => row(o, true))}
            </Fragment>
          );
        })}
      </div>

      {!loading && items.length === 0 && !error && (
        <div className="empty">
          {mode === 'saved' ? (
            <>
              <h2>Nothing saved yet</h2>
              <p>Swipe an item {readSide === 'right' ? 'left' : 'right'} in the inbox, or tap Save in the reader.</p>
            </>
          ) : mode === 'interesting' ? (
            <>
              <h2>Nothing starred yet</h2>
              <p>Tap the star in the reader when something was worth it. Stars help the Top sort and the digest learn what you value.</p>
            </>
          ) : filters.view === 'likely' && !filters.source && !filters.category ? (
            <>
              <h2>Nothing likely interesting yet</h2>
              <p>
                The PC helper picks out unread items close in meaning to the ones you starred as Interesting. It needs at least five
                stars and the helper running, and gets better with more.
              </p>
            </>
          ) : filters.view === 'unlikely' && !filters.source && !filters.category ? (
            <>
              <h2>Nothing flagged as probably not for you</h2>
              <p>
                The PC helper picks out unread items close in meaning to the ones you marked Not interested (a long swipe on the read
                side), unless they are also close to your stars. It needs at least five Not interested marks and the helper running.
              </p>
            </>
          ) : filters.view === 'adverts' && !filters.source && !filters.category ? (
            <>
              <h2>No adverts</h2>
              <p>
                Items the AI on your PC finds are only an advert (a sale, a product launch, "upgrade to paid") come here instead of the
                Inbox. Tap Advert? in the reader to add one it missed. Settings › PC helper and AI › Adverts.
              </p>
            </>
          ) : filters.view !== 'inbox' || filters.source || filters.category ? (
            <>
              <h2>Nothing here</h2>
              <p>Try a different filter.</p>
            </>
          ) : (
            <>
              <h2>Your inbox is empty</h2>
              <p>
                Create a sign-up address for a newsletter and paste it into the newsletter's form.
                {me.domain ? ` Anything sent to @${me.domain} lands here.` : ''}
              </p>
              <Link to="/add" className="btn btn--primary">
                <IconPlus size={18} /> Add a newsletter
              </Link>
            </>
          )}
        </div>
      )}

      {loading && <div className="spinner">Loading…</div>}
      {!loading && (cursor || (mode === 'inbox' && unreadLoaded > 1)) && (
        <div className="loadmore">
          {mode === 'inbox' && unreadLoaded > 1 && (
            <button className="btn" onClick={() => void markShownRead()}>
              Mark these {unreadLoaded} read
            </button>
          )}
          {cursor && (
            <button className="btn" onClick={() => void load(true)}>
              Load more
            </button>
          )}
        </div>
      )}
      {bbPick && <BringBackSheet dueAt={bbPick.bringBack?.dueAt ?? null} onPick={(d) => void pickBringBack(bbPick, d)} onClose={() => setBbPick(null)} />}
      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.action && (
            <button className="toast__undo" onClick={toast.action.run}>
              {toast.action.label}
            </button>
          )}
          {toast.undo && (
            <button className="toast__undo" onClick={toast.undo}>
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function KeyHeading({ group }: { group: KeyGroup }) {
  const { title, sub } = KEY_GROUPS[group];
  return (
    <div className="keyhead">
      <h2>{title}</h2>
      <span>{sub}</span>
    </div>
  );
}

/** Where the Key sort's short list stops, so there's a point to stop at. */
function KeyEnd({ found, rest }: { found: boolean; rest: number }) {
  return (
    <p className="keyend">
      <strong>{found ? 'That’s the key articles.' : 'Nothing stands out right now.'}</strong>{' '}
      {rest > 0 ? `The other ${rest} unread ${rest === 1 ? 'is' : 'are'} below, in Top order. No need to read them all.` : 'Everything else is below, in Top order.'}
    </p>
  );
}

/** Puts items carrying the same news id under the first of them in the list. */
function groupSameNews(items: ItemSummary[], on: boolean): { item: ItemSummary; others: ItemSummary[] }[] {
  if (!on) return items.map((item) => ({ item, others: [] }));
  const out: { item: ItemSummary; others: ItemSummary[] }[] = [];
  const lead = new Map<string, { item: ItemSummary; others: ItemSummary[] }>();
  for (const item of items) {
    const g = item.newsId ? lead.get(item.newsId) : undefined;
    if (g) {
      g.others.push(item);
      continue;
    }
    const row = { item, others: [] as ItemSummary[] };
    if (item.newsId) lead.set(item.newsId, row);
    out.push(row);
  }
  return out;
}
