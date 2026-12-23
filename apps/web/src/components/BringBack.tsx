import type { BackAgainEntry, BringBack, ItemSummary } from '@newsletterapp/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { setOpenedFrom } from '../openedFrom';

/**
 * Bring saved and starred articles back later: the date line on articles, the sheet
 * to change it, and the inbox's Back again strip. Days come back at 6am local time,
 * so they're waiting when the day starts.
 */

const DAY = 86_400_000;
const BACK_HOUR = 6;

/** 6am local on the day `days` from today. */
function morningIn(days: number, from = Date.now()): number {
  const d = new Date(from);
  d.setHours(BACK_HOUR, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/** 6am local on 31 December (next year's once this year's has passed). */
function endOfYear(from = Date.now()): number {
  const y = new Date(from).getFullYear();
  const at = new Date(y, 11, 31, BACK_HOUR).getTime();
  return at > from ? at : new Date(y + 1, 11, 31, BACK_HOUR).getTime();
}

/** A yyyy-mm-dd date from the date picker, at 6am local. */
function fromDateInput(v: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), BACK_HOUR).getTime();
}

function toDateInput(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dayLabel(ms: number, now = Date.now()): string {
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** "tomorrow", "in 5 days", "in 2 weeks", "in 3 months", "in a year". */
export function inWords(ms: number, now = Date.now()): string {
  const days = Math.round((ms - morningIn(0, now)) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days < 14) return `in ${days} days`;
  if (days < 60) return `in ${Math.round(days / 7)} weeks`;
  if (days < 330) return `in ${Math.round(days / 30)} months`;
  if (days < 550) return 'in a year';
  return `in ${Math.round(days / 365)} years`;
}

/** The line shown on an article: when it comes back, or that it came back. */
export function bringBackText(bb: BringBack, now = Date.now()): string {
  if (bb.dueAt === null) return 'Not coming back';
  if (bb.dueAt > now) return `Back ${inWords(bb.dueAt, now)} · ${dayLabel(bb.dueAt, now)}`;
  if (bb.doneAt) return `Came back ${dayLabel(bb.dueAt, now)}`;
  return 'Back now, at the top of the inbox';
}

/** The toast after a save or a star: "Saved · back in 2 weeks". */
export function savedToastText(what: 'Saved' | 'Starred', bb: BringBack | null | undefined): string {
  return bb?.dueAt && !bb.doneAt ? `${what} · back ${inWords(bb.dueAt)}` : what;
}

const CHOICES: { label: string; at: () => number }[] = [
  { label: 'Tomorrow', at: () => morningIn(1) },
  { label: '1 week', at: () => morningIn(7) },
  { label: '2 weeks', at: () => morningIn(14) },
  { label: '1 month', at: () => morningIn(30) },
  { label: '3 months', at: () => morningIn(91) },
  { label: 'End of year', at: () => endOfYear() },
];

/** Pick when an article comes back: quick choices, a date, or not at all. */
export function BringBackSheet({
  title = 'Bring this back',
  dueAt,
  onPick,
  onClose,
  allowNever = true,
}: {
  title?: string;
  dueAt: number | null;
  onPick: (dueAt: number | null) => void;
  onClose: () => void;
  allowNever?: boolean;
}) {
  const [date, setDate] = useState(() => toDateInput(dueAt && dueAt > Date.now() ? dueAt : morningIn(14)));
  const picked = fromDateInput(date);
  return (
    <div className="sheet" role="dialog" aria-label={title}>
      <div className="sheet__scrim" onClick={onClose} />
      <div className="sheet__panel bbsheet">
        <strong>{title}</strong>
        {dueAt !== null && dueAt > Date.now() && <span className="muted" style={{ fontSize: 13 }}>Now: {bringBackText({ kind: 'saved', dueAt, setAt: 0, doneAt: null })}</span>}
        <div className="bbsheet__grid">
          {CHOICES.map((c) => (
            <button key={c.label} className="btn" onClick={() => onPick(c.at())}>
              {c.label}
            </button>
          ))}
        </div>
        <form
          className="bbsheet__date"
          onSubmit={(e) => {
            e.preventDefault();
            if (picked && picked > Date.now()) onPick(picked);
          }}
        >
          <label htmlFor="bb-date">
            Or on
          </label>
          <input id="bb-date" className="input" type="date" min={toDateInput(morningIn(1))} value={date} onChange={(e) => setDate(e.target.value)} />
          <button className="btn btn--primary" type="submit" disabled={!picked || picked <= Date.now()}>
            Set
          </button>
        </form>
        <div className="inline" style={{ justifyContent: 'space-between' }}>
          {allowNever ? (
            <button className="btn btn--ghost btn--small" onClick={() => onPick(null)}>
              Don't bring this one back
            </button>
          ) : (
            <span />
          )}
          <button className="btn btn--ghost btn--small" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The date line under an article (reader) or a Saved/Interesting row: tap to change.
 * Articles with no date show "Bring back later…" in the reader only (showEmpty).
 */
export function BringBackLine({
  item,
  onChange,
  showEmpty = false,
}: {
  item: ItemSummary;
  onChange: (bb: BringBack | null) => void;
  showEmpty?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const bb = item.bringBack ?? null;
  if (!bb && !showEmpty) return null;
  async function pick(dueAt: number | null) {
    setOpen(false);
    setBusy(true);
    try {
      onChange((await api.setBringBack(item.id, dueAt)).bringBack);
    } catch {
      // Left as it was; the line still shows the old date.
    } finally {
      setBusy(false);
    }
  }
  const upcoming = bb?.dueAt != null && bb.dueAt > Date.now();
  return (
    <>
      <button
        type="button"
        className={`bbline${upcoming ? ' bbline--on' : ''}`}
        disabled={busy}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <IconClock />
        {bb ? bringBackText(bb) : 'Bring back later…'}
        <span className="bbline__change">{bb ? 'Change' : ''}</span>
      </button>
      {open && <BringBackSheet dueAt={bb?.dueAt ?? null} onPick={(d) => void pick(d)} onClose={() => setOpen(false)} allowNever={Boolean(bb)} />}
    </>
  );
}

function IconClock() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function whyLine(e: BackAgainEntry, now = Date.now()): string {
  const bb = e.bringBack;
  const what = bb.kind === 'starred' ? 'Starred' : bb.kind === 'picked' ? 'You asked for it back' : 'Saved';
  const ago = Math.max(1, Math.round((now - bb.setAt) / DAY));
  const when = ago < 14 ? `${ago} day${ago === 1 ? '' : 's'} ago` : ago < 60 ? `${Math.round(ago / 7)} weeks ago` : `${Math.round(ago / 30)} months ago`;
  return `${what} ${when}`;
}

/**
 * The inbox's Back again strip: saved and starred articles whose date has come.
 * Open (counts as done), Again later (the same wait again), Pick a date, or Done.
 * Hidden when nothing is due.
 */
export function BackAgainStrip() {
  const [entries, setEntries] = useState<BackAgainEntry[]>([]);
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem('backAgain:folded') !== '1';
    } catch {
      return true;
    }
  });
  const [picking, setPicking] = useState<BackAgainEntry | null>(null);
  const [undo, setUndo] = useState<{ entry: BackAgainEntry; text: string } | null>(null);
  const undoTimer = useRef<number | undefined>(undefined);

  const load = useCallback(() => {
    api
      .backAgain()
      .then((r) => setEntries(r.entries))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    return () => window.clearTimeout(undoTimer.current);
  }, [load]);

  function fold(next: boolean) {
    setOpen(next);
    try {
      localStorage.setItem('backAgain:folded', next ? '0' : '1');
    } catch {
      // storage blocked: it just opens again next time
    }
  }

  function settle(entry: BackAgainEntry, text: string) {
    setEntries((prev) => prev.filter((e) => e.item.id !== entry.item.id));
    window.clearTimeout(undoTimer.current);
    setUndo({ entry, text });
    undoTimer.current = window.setTimeout(() => setUndo(null), 6000);
  }

  async function act(entry: BackAgainEntry, action: 'done' | 'later', dueAt?: number) {
    try {
      const r = await api.backAgainAction(entry.item.id, action, dueAt);
      settle(entry, action === 'done' ? 'Done: it won’t come back' : `Back ${inWords(r.bringBack.dueAt ?? Date.now())}`);
    } catch {
      // Stays in the strip.
    }
  }

  async function undoLast() {
    if (!undo) return;
    const { entry } = undo;
    setUndo(null);
    try {
      const bb = entry.bringBack;
      if (bb.dueAt != null) await api.backAgainUndo(entry.item.id, { dueAt: bb.dueAt, setAt: bb.setAt });
      load();
    } catch {
      // Nothing to undo with
    }
  }

  /** Opening one from here counts as Done. */
  function opened(entry: BackAgainEntry) {
    setOpenedFrom('back-again');
    void api.backAgainAction(entry.item.id, 'done').catch(() => undefined);
  }

  if (!entries.length && !undo) return null;
  return (
    <section className="backagain" aria-label="Back again">
      {entries.length > 0 && (
        <button className="backagain__head" aria-expanded={open} onClick={() => fold(!open)}>
          <span>Back again · {entries.length}</span>
          <span className="backagain__fold">{open ? 'Hide' : 'Show'}</span>
        </button>
      )}
      {open &&
        entries.map((e) => (
          <div key={e.item.id} className="backagain__row">
            <span className="backagain__why">
              {whyLine(e)}
              {e.item.sourceName ? ` · ${e.item.sourceName}` : ''}
            </span>
            <Link to={`/item/${e.item.id}`} className="backagain__title" onClick={() => opened(e)}>
              {e.item.subject}
            </Link>
            <div className="backagain__actions">
              <Link to={`/item/${e.item.id}`} className="btn btn--primary btn--small" onClick={() => opened(e)}>
                Open
              </Link>
              <button className="btn btn--small" onClick={() => void act(e, 'later')} title="The same wait again">
                Again later
              </button>
              <button className="btn btn--small" onClick={() => setPicking(e)}>
                Pick a date
              </button>
              <button className="btn btn--small" onClick={() => void act(e, 'done')} title="It won't come back (it stays saved or starred)">
                Done
              </button>
            </div>
          </div>
        ))}
      {undo && (
        <div className="backagain__undo" role="status">
          <span>{undo.text}</span>
          <button className="btn btn--ghost btn--small" onClick={() => void undoLast()}>
            Undo
          </button>
        </div>
      )}
      {picking && (
        <BringBackSheet
          title="Bring it back again"
          dueAt={null}
          allowNever={false}
          onClose={() => setPicking(null)}
          onPick={(d) => {
            const entry = picking;
            setPicking(null);
            if (d !== null) void act(entry, 'later', d);
          }}
        />
      )}
    </section>
  );
}
