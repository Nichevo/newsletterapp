import { EXPIRY_TAG_NIGHTS, nightsLeft, type ExpiringTonight, type ExpiryAction, type ExpiryHold, type ExpiryInfo, type ItemSummary } from '@newsletterapp/shared';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { setOpenedFrom } from '../openedFrom';

/**
 * Expiring news: the Expires tag (inbox rows in the last two days, and at the top of
 * every news article), its choices, and the inbox's line about news in its last day.
 */

const HOUR = 3_600_000;

/** The evening a leaving time belongs to: news goes in the small hours of the next morning. */
const eveningOf = (at: number) => new Date(at - 6 * HOUR);

const dayWords = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

function whenWords(leavesAt: number): string {
  const n = nightsLeft(leavesAt);
  return n === 0 ? 'tonight' : n === 1 ? 'tomorrow' : `on ${dayWords(eveningOf(leavesAt))}`;
}

const HOLD_TEXT: Record<ExpiryHold, string> = {
  you: 'you kept it',
  information: 'information never expires',
  unsure: 'the PC wasn’t sure it’s news',
  saved: 'you saved it',
  starred: 'you starred it',
  highlighted: 'you highlighted it',
  tagged: 'you tagged it',
  returns: 'it’s set to come back',
  story: 'you follow its story',
  likely: 'it’s Likely interesting',
  source_never: 'its source never expires',
  source_keep: 'its source always stays in the inbox',
  source_read: 'you usually read this source',
  added: 'you added it yourself',
};

/** The tag's words at the top of an article. Opening one marks it read, which stops the clock. */
export function expiryText(e: ExpiryInfo, read: boolean): string {
  if (e.outcome === 'expired' && e.goneAt) return `Expired ${dayWords(eveningOf(e.goneAt))}`;
  if (e.kind !== 'news') return e.kind === 'information' ? 'Information · never expires' : 'News or information? · never expires';
  if (e.outcome === 'back') return 'News · you put it back, so it stays';
  if (e.hold) return `News · stays: ${HOLD_TEXT[e.hold]}`;
  if (e.outcome === 'practice' && e.goneAt) return `News · would have expired ${dayWords(eveningOf(e.goneAt))}`;
  if (!e.leavesAt) return 'News';
  const when = whenWords(e.leavesAt);
  if (e.practice) return read ? `News · would have expired ${when}` : `News · would expire ${when}`;
  return read ? `News · was due to expire ${when}` : `News · expires ${when}`;
}

function IconClock() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/** What happened, for the note with Undo: null when there's nothing to undo it with. */
export interface ExpiryDone {
  text: string;
  item: ItemSummary;
  undo: boolean;
}

interface SheetProps {
  item: ItemSummary;
  onDone: (d: ExpiryDone) => void;
  onClose: () => void;
}

function why(e: ExpiryInfo, read: boolean): string {
  if (e.kind === 'information') return 'It should still be worth reading in a month, so it never leaves the inbox by itself.';
  if (e.kind === 'unsure') return 'The PC couldn’t tell whether this is news or information, so it never leaves the inbox by itself.';
  const what = e.by === 'you' ? 'You said this is news.' : 'It reports something that changes from week to week.';
  if (e.hold) return `${what} It never leaves by itself, because ${HOLD_TEXT[e.hold]}.`;
  if (e.outcome === 'back') return `${what} It expired and you put it back, so it stays now.`;
  if (e.outcome === 'expired') return `${what} It left the inbox without being read.`;
  const practice = e.practice ? ' This is the practice run, so nothing really leaves yet.' : '';
  if (read) return `${what} Opening it counts as reading, so it won’t expire now. Mark it unread and the date comes back.${practice}`;
  return `${what} If it’s still unread by then, it moves to Expired, where you can put it back.${practice}`;
}

function ExpirySheet({ item, onDone, onClose }: SheetProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const e = item.expiry!;
  const read = Boolean(item.readAt);
  const source = item.sourceName ?? item.fromName ?? 'this source';
  useEffect(() => {
    const onKey = (k: KeyboardEvent) => k.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function run(fn: () => Promise<ExpiryDone>) {
    setBusy(true);
    setError(null);
    try {
      onDone(await fn());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work');
      setBusy(false);
    }
  }
  const act = (action: ExpiryAction, text: string) => run(async () => ({ text, item: (await api.expiryAction(item.id, action)).item ?? item, undo: action !== 'back' }));
  const never = () =>
    run(async () => {
      await api.updateSource(item.sourceId!, { neverExpires: true });
      return { text: `${source} never expires now`, item: await api.item(item.id), undo: false };
    });
  const choice = (title: string, sub: string, onClick: () => void) => (
    <button type="button" className="exsheet__choice" disabled={busy} onClick={onClick}>
      <strong>{title}</strong>
      <span>{sub}</span>
    </button>
  );
  const title = e.outcome === 'expired' ? 'Expired' : e.kind === 'news' ? 'Marked as news' : e.kind === 'information' ? 'Marked as information' : 'News or information?';

  return createPortal(
    // Clicks stay in here: the sheet belongs to a row that opens its article when tapped.
    <div className="sheet" role="dialog" aria-label={title} onClick={(ev) => ev.stopPropagation()} onPointerDown={(ev) => ev.stopPropagation()}>
      <div className="sheet__scrim" onClick={onClose} />
      <div className="sheet__panel exsheet">
        <strong style={{ fontSize: 17 }}>{title}</strong>
        <span className="muted" style={{ fontSize: 14 }}>
          {why(e, read)}
        </span>
        {error && <span className="hint">{error}</span>}
        <div>
          {e.outcome === 'expired' && choice('Put it back', 'Back in the inbox, and it won’t expire again', () => void act('back', 'Back in the inbox'))}
          {e.outcome !== 'expired' && e.hold !== 'you' && choice(read ? 'Keep it unread' : 'Keep it', 'Stays in the inbox and never expires', () => void act('keep', 'Kept: it won’t expire'))}
          {e.kind !== 'information' && choice('This is information, not news', 'Fixes this one and shows the PC what you mean', () => void act('information', 'Marked as information'))}
          {e.kind !== 'news' && choice('This is news', 'It can expire like other news, and shows the PC what you mean', () => void act('news', 'Marked as news'))}
          {e.kind === 'news' && item.sourceId && e.hold !== 'source_never' && choice(`Never expire anything from ${source}`, 'You can change this on the source’s page', () => void never())}
          {e.kind === 'news' && item.status === 'inbox' && e.outcome !== 'expired' && choice('Let it go now', 'Moves it to Expired straight away', () => void act('go', 'Moved to Expired'))}
        </div>
        <div className="inline" style={{ justifyContent: 'space-between' }}>
          <Link to="/settings/expiry" className="hint">
            Expiring news settings
          </Link>
          <button type="button" className="btn btn--ghost btn--small" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** On an inbox row, only in the last two days and only while it's unread. */
export function ExpiresChip({ item, onDone }: { item: ItemSummary; onDone?: (d: ExpiryDone) => void }) {
  const [open, setOpen] = useState(false);
  const e = item.expiry;
  if (!e?.leavesAt || item.readAt || item.status !== 'inbox') return null;
  const n = nightsLeft(e.leavesAt);
  if (n > EXPIRY_TAG_NIGHTS) return null;
  const text = `${e.practice ? 'Would expire' : 'Expires'} ${n === 0 ? 'tonight' : 'tomorrow'}`;
  if (!onDone) return <span className="exchip">{text}</span>;
  return (
    <>
      <button
        type="button"
        className="exchip exchip--button"
        title="News leaves the inbox if it’s still unread. Tap for choices"
        onPointerDown={(ev) => ev.stopPropagation()}
        onKeyDown={(ev) => ev.stopPropagation()}
        onClick={(ev) => {
          ev.stopPropagation();
          setOpen(true);
        }}
      >
        <IconClock />
        {text}
      </button>
      {open && <ExpirySheet item={item} onDone={onDone} onClose={() => setOpen(false)} />}
    </>
  );
}

/** At the top of an article in the reader: when it goes, or was due to, with the choices. */
export function ExpiryTag({ item, onDone }: { item: ItemSummary; onDone: (d: ExpiryDone) => void }) {
  const [open, setOpen] = useState(false);
  const e = item.expiry;
  if (!e) return null;
  const quiet = e.kind !== 'news' && e.outcome !== 'expired';
  return (
    <>
      <button type="button" className={quiet ? 'extag extag--quiet' : 'extag'} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <IconClock />
        {expiryText(e, Boolean(item.readAt))}
      </button>
      {open && <ExpirySheet item={item} onDone={onDone} onClose={() => setOpen(false)} />}
    </>
  );
}

// ---------- The inbox's last-day line ----------

/** Kept a few minutes, so going in and out of articles doesn't ask again each time. */
let tonightCache: { at: number; data: ExpiringTonight } | null = null;
const TONIGHT_MS = 10 * 60_000;
const HIDE_KEY = 'expiring:hidden';
const today = () => new Date().toDateString();

/**
 * One line about the news in its last day, folded until tapped. The few closest to
 * what you read come with it; the rest go quietly, and can be put back from Expired.
 */
export function ExpiringStrip() {
  const [data, setData] = useState<ExpiringTonight | null>(tonightCache?.data ?? null);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(HIDE_KEY) === today();
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (hidden || (tonightCache && Date.now() - tonightCache.at < TONIGHT_MS)) return;
    let alive = true;
    api
      .expiringTonight()
      .then((d) => {
        tonightCache = { at: Date.now(), data: d };
        if (alive) setData(d);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [hidden]);

  function drop(id: string) {
    setData((d) => {
      if (!d) return d;
      const next = { ...d, count: d.count - 1, top: d.top.filter((i) => i.id !== id) };
      if (tonightCache) tonightCache = { ...tonightCache, data: next };
      return next;
    });
  }
  async function keep(item: ItemSummary) {
    try {
      await api.expiryAction(item.id, 'keep');
      drop(item.id);
    } catch {
      // Stays in the list.
    }
  }

  if (hidden || !data || data.count <= 0) return null;
  const { count, practice, top } = data;
  const rest = count - top.length;
  return (
    <section className="backagain expiring" aria-label="News expiring tonight">
      <button className="backagain__head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>
          {count} article{count === 1 ? '' : 's'} {practice ? 'would expire' : count === 1 ? 'expires' : 'expire'} tonight
        </span>
        <span className="backagain__fold">{open ? 'Hide' : 'See them'}</span>
      </button>
      {open && (
        <>
          {top.map((i) => (
            <div key={i.id} className="backagain__row">
              <span className="backagain__why">
                {i.sourceName ?? i.fromName}
                {i.likely ? ' · Likely interesting' : ''}
              </span>
              <Link
                to={`/item/${i.id}`}
                className="backagain__title"
                onClick={() => {
                  setOpenedFrom('last-day');
                  drop(i.id);
                }}
              >
                {i.subject}
              </Link>
              <div className="backagain__actions">
                <button className="btn btn--small" onClick={() => void keep(i)} title="Stays in the inbox and never expires">
                  Keep
                </button>
              </div>
            </div>
          ))}
          <div className="backagain__undo">
            <span className="muted" style={{ fontSize: 13 }}>
              {rest > 0 ? `These are closest to what you read. The other ${rest} ${practice ? 'would go' : rest === 1 ? 'goes' : 'go'} quietly. ` : ''}
              {practice ? 'Practice run: nothing really leaves yet.' : 'You can put any of them back from Expired.'}
            </span>
            <button
              className="btn btn--ghost btn--small"
              onClick={() => {
                try {
                  localStorage.setItem(HIDE_KEY, today());
                } catch {
                  // storage blocked: it shows again next time
                }
                setHidden(true);
              }}
            >
              Not today
            </button>
          </div>
        </>
      )}
    </section>
  );
}
