import type { ItemSummary, KeyKind } from '@newsletterapp/shared';
import { DEFAULT_KEY_KINDS, KEY_KINDS } from '@newsletterapp/shared';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { kindDot } from '../keySentences';

/**
 * Trial inbox views: other ways to see many unread items at once and judge them
 * without opening each one. Each uses what the list already carries (summary,
 * tags, story, score, Likely / Probably not, key sentences). Every item keeps
 * an Open link and a Mark read button. Chosen per device from the inbox.
 */
export type TrialView = 'list' | 'web' | 'lines' | 'front' | 'radar' | 'wall' | 'river';

export const TRIAL_VIEWS: { id: TrialView; label: string; hint: string }[] = [
  { id: 'list', label: 'List', hint: 'The usual inbox list' },
  { id: 'web', label: 'Web', hint: 'Linked articles as a web, by story, tag or source' },
  { id: 'lines', label: 'Lines', hint: 'Each story is a line, each article a stop' },
  { id: 'front', label: 'Front page', hint: 'Laid out like a morning newspaper' },
  { id: 'radar', label: 'Radar', hint: 'Closer to the middle means more likely for you' },
  { id: 'wall', label: 'Wall', hint: 'Bigger, darker tiles deserve you more' },
  { id: 'river', label: 'River', hint: 'Only the coloured key sentences, by story' },
];

const KEY = 'inbox:trialView';

export function getTrialView(): TrialView {
  try {
    const v = localStorage.getItem(KEY);
    return TRIAL_VIEWS.some((t) => t.id === v) ? (v as TrialView) : 'list';
  } catch {
    return 'list';
  }
}

export function setTrialView(v: TrialView) {
  try {
    if (v === 'list') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, v);
  } catch {
    // Not remembered on this device.
  }
}

export interface TrialActions {
  read: (item: ItemSummary) => void;
  unread: (item: ItemSummary) => void;
  notInterested: (item: ItemSummary) => void;
  save: (item: ItemSummary) => void;
  /** Marks these read together, with Undo; label names them in the toast. */
  readMany: (items: ItemSummary[], label: string) => void;
}

// ---------- shared helpers ----------

const KIND_NAME: Record<KeyKind, string> = Object.fromEntries(DEFAULT_KEY_KINDS.map((k) => [k.id, k.name])) as Record<KeyKind, string>;

/** 0-100: the item's score, pulled up by Likely interesting and down by Probably not for you. */
export function interest(i: ItemSummary): number {
  let s = i.score ?? 50;
  if (i.likely) s = Math.max(s, 75);
  if (i.unlikely) s = Math.min(s, 25);
  if (i.interestingAt) s = Math.max(s, 85);
  return Math.max(0, Math.min(100, s));
}

type Band = 'read' | 'summary' | 'glance' | 'skip';
function band(i: ItemSummary): Band {
  const s = interest(i);
  return i.unlikely || s < 30 ? 'skip' : s >= 70 ? 'read' : s >= 48 ? 'summary' : 'glance';
}
const BAND_LABEL: Record<Band, string> = { read: 'Worth reading', summary: 'Summary is enough', glance: 'Glance', skip: 'Probably not for you' };

function minutes(i: ItemSummary): number {
  return Math.max(1, Math.round((i.wordCount ?? 300) / 230));
}
function aiLine(i: ItemSummary): string {
  return i.summary ?? i.preheader ?? i.snippet ?? '';
}
function firstSentence(t: string): string {
  const m = /^(.{20,220}?[.!?])(\s|$)/.exec(t);
  return m ? m[1]! : t.length > 200 ? `${t.slice(0, 200)}…` : t;
}
function source(i: ItemSummary): string {
  return i.sourceName ?? i.fromName ?? 'Unknown source';
}
function sum(list: ItemSummary[], f: (i: ItemSummary) => number) {
  return list.reduce((s, i) => s + f(i), 0);
}
const unreadOf = (list: ItemSummary[]) => list.filter((i) => !i.readAt);

/** True on a mouse/trackpad: hover peeks, click opens. On touch a tap peeks first. */
function useHover(): boolean {
  const [h, setH] = useState(() => window.matchMedia('(hover: hover) and (pointer: fine)').matches);
  useEffect(() => {
    const m = window.matchMedia('(hover: hover) and (pointer: fine)');
    const on = () => setH(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return h;
}

/** Picks an item to peek at: hover on PC, tap on touch (click on PC opens it). */
function usePeek(items: ItemSummary[]) {
  const hover = useHover();
  const navigate = useNavigate();
  const [id, setId] = useState<string | null>(null);
  const item = items.find((i) => i.id === id) ?? null;
  const bind = (i: ItemSummary) => ({
    onMouseEnter: hover ? () => setId(i.id) : undefined,
    onFocus: () => setId(i.id),
    onClick: () => (hover ? navigate(`/item/${i.id}`) : setId(i.id)),
    'aria-label': i.subject,
  });
  return { item, setId, bind, hover };
}

interface Story {
  key: string;
  title: string;
  followed: boolean;
  items: ItemSummary[];
}

/** Stories with 2+ loaded items, best first; everything else by category. */
function storyGroups(items: ItemSummary[]): { stories: Story[]; loose: Story[] } {
  const by = new Map<string, Story>();
  for (const i of items) {
    if (!i.story) continue;
    const g = by.get(i.story.id) ?? { key: `s:${i.story.id}`, title: i.story.title, followed: i.story.followed, items: [] };
    g.items.push(i);
    by.set(i.story.id, g);
  }
  const stories = [...by.values()].filter((g) => g.items.length > 1);
  const inStory = new Set(stories.flatMap((g) => g.items.map((i) => i.id)));
  const cats = new Map<string, Story>();
  for (const i of items) {
    if (inStory.has(i.id)) continue;
    const c = i.category ?? 'Other';
    const g = cats.get(c) ?? { key: `c:${c}`, title: c, followed: false, items: [] };
    g.items.push(i);
    cats.set(c, g);
  }
  const rank = (g: Story) => (g.followed ? 1000 : 0) + Math.max(...g.items.map(interest));
  for (const g of [...stories, ...cats.values()]) g.items.sort((a, b) => interest(b) - interest(a));
  return { stories: stories.sort((a, b) => rank(b) - rank(a)), loose: [...cats.values()].sort((a, b) => rank(b) - rank(a)) };
}

/** The article is barely longer than its AI summary: the summary is all there is. */
function SumAll({ item }: { item: ItemSummary }) {
  if (!item.summaryIsAll) return null;
  return (
    <span className="chip chip--outline chip--sumall tv-sumall" title="The article is barely longer than its AI summary, so opening it adds little. Reading the summary counts as reading it in full.">
      Summary is all
    </span>
  );
}

function Score({ item }: { item: ItemSummary }) {
  const b = band(item);
  return (
    <span className={`tv-score tv-score--${b}`} title={BAND_LABEL[b]}>
      {b === 'skip' ? 'Probably not' : interest(item)}
    </span>
  );
}

function KeyStripe({ item }: { item: ItemSummary }) {
  const kinds = (item.keyLines ?? []).slice(0, 8).map((k) => k.kind);
  if (!kinds.length) return null;
  return (
    <span className="tv-stripe" aria-hidden="true">
      {kinds.map((k, n) => (
        <i key={n} style={{ background: kindDot(k) }} />
      ))}
    </span>
  );
}

function KeyLine({ kind, quote, from }: { kind: KeyKind; quote: string; from?: string }) {
  return (
    <div className="tv-key">
      <span className="tv-key__bar" style={{ background: kindDot(kind) }} />
      <span>
        <b style={{ color: kindDot(kind) }}>{KIND_NAME[kind]}</b> {quote}
        {from && <span className="tv-muted"> · {from}</span>}
      </span>
    </div>
  );
}

function ReadButton({ item, actions, small }: { item: ItemSummary; actions: TrialActions; small?: boolean }) {
  return (
    <button
      className={`btn ${small ? 'btn--small ' : ''}tv-readbtn${item.readAt ? ' tv-readbtn--done' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        if (item.readAt) actions.unread(item);
        else actions.read(item);
      }}
      aria-label={item.readAt ? `Mark unread: ${item.subject}` : `Mark read: ${item.subject}`}
      title={item.readAt ? 'Read · tap to mark unread' : 'Mark read'}
    >
      {item.readAt ? '✓ Read' : 'Mark read'}
    </button>
  );
}

/** Everything about one item without opening it, with the usual actions. */
function Peek({ item, actions, onClose }: { item: ItemSummary | null; actions: TrialActions; onClose?: () => void }) {
  if (!item)
    return (
      <div className="tv-peek tv-peek--empty">
        <p className="tv-muted">Hover over an article (or tap it on a touch screen) to see its summary, key sentences and tags here.</p>
      </div>
    );
  const keys = (item.keyLines ?? []).slice(0, 3);
  return (
    <div className="tv-peek">
      <div className="tv-peek__meta">
        <span>
          {source(item)} · {minutes(item)} min
        </span>
        <SumAll item={item} />
        <Score item={item} />
        {onClose && (
          <button className="tv-peek__close" onClick={onClose} aria-label="Close">
            ×
          </button>
        )}
      </div>
      <Link to={`/item/${item.id}`} className="tv-peek__title">
        {item.subject}
      </Link>
      {item.story && (
        <div className="tv-peek__story">
          Story: {item.story.title} · {item.story.items} articles{item.story.followed ? ' · followed' : ''}
        </div>
      )}
      {aiLine(item) && <p className="tv-peek__ai">{aiLine(item)}</p>}
      {keys.map((k, n) => (
        <KeyLine key={n} kind={k.kind} quote={k.quote} />
      ))}
      {item.tags.length > 0 && (
        <div className="tv-tags">
          {item.tags.slice(0, 6).map((t) => (
            <Link key={t} to={`/tag/${encodeURIComponent(t)}`} className="tv-tag">
              #{t}
            </Link>
          ))}
        </div>
      )}
      <div className="tv-peek__actions">
        <Link to={`/item/${item.id}`} className="btn btn--primary btn--small">
          Open
        </Link>
        <ReadButton item={item} actions={actions} small />
        {!item.readAt && (
          <button className="btn btn--ghost btn--small" onClick={() => actions.notInterested(item)}>
            Not interested
          </button>
        )}
        <button className="btn btn--ghost btn--small" onClick={() => actions.save(item)}>
          {item.savedAt ? 'Saved ✓' : 'Save'}
        </button>
      </div>
    </div>
  );
}

/** Main area plus the peek: a side panel on wide screens, a sheet at the bottom on phones. */
function Split({ children, peek, onClose, open }: { children: ReactNode; peek: ReactNode; onClose: () => void; open: boolean }) {
  return (
    <div className={`tv-split${open ? ' tv-split--open' : ''}`}>
      <div className="tv-split__main">{children}</div>
      <aside className="tv-split__side">
        {peek}
        <button className="tv-sheetclose btn btn--ghost btn--small" onClick={onClose}>
          Close
        </button>
      </aside>
    </div>
  );
}

function GroupRead({ items, actions, label, text }: { items: ItemSummary[]; actions: TrialActions; label: string; text?: string }) {
  const left = unreadOf(items);
  if (!items.length) return null;
  if (!left.length) return <span className="tv-muted tv-small">All read</span>;
  return (
    <button className="btn btn--small tv-groupbtn" onClick={() => actions.readMany(left, label)}>
      {text ?? `Mark ${left.length} read`}
    </button>
  );
}

// ---------- 1. Web ----------

type Lens = 'story' | 'tag' | 'source';

/** Groups of 2+ as their own webs; the ones left on their own share one last group. */
function webClusters(items: ItemSummary[], lens: Lens): Story[] {
  const all = webGroups(items, lens);
  const many = all.filter((g) => g.items.length > 1);
  const alone = all.filter((g) => g.items.length === 1).flatMap((g) => g.items);
  if (alone.length) many.push({ key: 'alone', title: 'On their own', followed: false, items: alone.sort((a, b) => interest(b) - interest(a)) });
  return many;
}

function webGroups(items: ItemSummary[], lens: Lens): Story[] {
  if (lens === 'story') {
    const { stories, loose } = storyGroups(items);
    return [...stories, ...loose];
  }
  const keyOf = (i: ItemSummary): string => {
    if (lens === 'source') return source(i);
    let best = '';
    let bestN = 1;
    for (const t of i.tags) {
      const n = tagCount.get(t) ?? 0;
      if (n > bestN) {
        best = t;
        bestN = n;
      }
    }
    return best ? `#${best}` : 'No shared tag';
  };
  const tagCount = new Map<string, number>();
  if (lens === 'tag') for (const i of items) for (const t of i.tags) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
  const by = new Map<string, Story>();
  for (const i of items) {
    const k = keyOf(i);
    const g = by.get(k) ?? { key: k, title: k, followed: false, items: [] };
    g.items.push(i);
    by.set(k, g);
  }
  const all = [...by.values()];
  for (const g of all) g.items.sort((a, b) => interest(b) - interest(a));
  return all.sort((a, b) => (a.items.length > 1 ? 0 : 1) - (b.items.length > 1 ? 0 : 1) || Math.max(...b.items.map(interest)) - Math.max(...a.items.map(interest)));
}

const WEB_MAX = 9;

function WebCluster({ g, peek, actions }: { g: Story; peek: ReturnType<typeof usePeek>; actions: TrialActions }) {
  if (g.key === 'alone')
    // Not linked to anything else: a loose scatter, no lines.
    return (
      <section className="tv-web__cluster tv-web__cluster--alone">
        <header className="tv-web__head">
          <span className="tv-web__title">{g.title}</span>
          <span className="tv-muted tv-small">
            {g.items.length} · {sum(unreadOf(g.items), minutes)} min
          </span>
          <GroupRead items={g.items} actions={actions} label={g.title} />
        </header>
        <div className="tv-web__loose">
          {g.items.map((i) => (
            <button
              key={i.id}
              {...peek.bind(i)}
              className={`tv-node tv-node--loose tv-node--${band(i)}${peek.item?.id === i.id ? ' tv-node--on' : ''}${i.readAt ? ' tv-done' : ''}`}
              style={{ ['--d' as string]: `${12 + interest(i) / 5}px` }}
            >
              <span className="tv-node__dot" />
              <span className="tv-node__label">{i.subject}</span>
              <span className="tv-node__src">
                {source(i)} · {interest(i)}
              </span>
            </button>
          ))}
        </div>
      </section>
    );
  const shown = g.items.slice(0, WEB_MAX);
  const more = g.items.length - shown.length;
  const n = shown.length;
  // Hub in the middle, articles round it; one article sits beside its label.
  // Two sit either side of the hub; more go round it from the top.
  const R = n <= 1 ? 0 : n === 2 ? 30 : 34;
  const start = n === 2 ? Math.PI : -Math.PI / 2;
  const pos = shown.map((_, k) => {
    const a = start + (2 * Math.PI * k) / Math.max(n, 1);
    return { x: 50 + R * Math.cos(a), y: 46 + 36 * Math.sin(a) };
  });
  return (
    <section className="tv-web__cluster">
      <header className="tv-web__head">
        <span className="tv-web__title">
          {g.followed && <span className="tv-pill">Followed</span>} {g.title}
        </span>
        <span className="tv-muted tv-small">
          {g.items.length} · {sum(unreadOf(g.items), minutes)} min
        </span>
        <GroupRead items={g.items} actions={actions} label={g.title} />
      </header>
      <div className={`tv-web__map${n <= 1 ? ' tv-web__map--one' : n === 2 ? ' tv-web__map--two' : ''}`}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {pos.map((p, k) => (
            <line key={k} x1="50" y1="46" x2={p.x} y2={p.y} className={peek.item && shown[k]!.id === peek.item.id ? 'on' : ''} />
          ))}
        </svg>
        {n > 1 && <span className="tv-web__hub">{g.title.length > 28 ? `${g.title.slice(0, 26)}…` : g.title}</span>}
        {shown.map((i, k) => {
          const s = interest(i);
          return (
            <button
              key={i.id}
              {...peek.bind(i)}
              className={`tv-node tv-node--${band(i)}${peek.item?.id === i.id ? ' tv-node--on' : ''}${i.readAt ? ' tv-done' : ''}`}
              style={{ left: `${pos[k]!.x}%`, top: `${pos[k]!.y}%`, ['--d' as string]: `${12 + s / 5}px` }}
            >
              <span className="tv-node__dot" />
              <span className="tv-node__label">{i.subject}</span>
              <span className="tv-node__src">
                {source(i)} · {s}
              </span>
            </button>
          );
        })}
      </div>
      {more > 0 && <div className="tv-muted tv-small">+{more} more in this group</div>}
    </section>
  );
}

function WebView({ items, actions }: { items: ItemSummary[]; actions: TrialActions }) {
  const [lens, setLens] = useState<Lens>('story');
  const clusters = useMemo(() => webClusters(items, lens), [items, lens]);
  const peek = usePeek(items);
  return (
    <Split open={!!peek.item} onClose={() => peek.setId(null)} peek={<Peek item={peek.item} actions={actions} onClose={() => peek.setId(null)} />}>
      <div className="tv-bar">
        <span className="tv-muted tv-small">Link by</span>
        {(
          [
            ['story', 'Stories'],
            ['tag', 'Tags'],
            ['source', 'Sources'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={`tv-seg${lens === id ? ' tv-seg--on' : ''}`} onClick={() => setLens(id)}>
            {label}
          </button>
        ))}
        <span className="tv-muted tv-small tv-bar__hint">{peek.hover ? 'Hover to peek, click to open' : 'Tap to peek'}</span>
      </div>
      <div className="tv-web">
        {clusters.map((g) => (
          <WebCluster key={g.key} g={g} peek={peek} actions={actions} />
        ))}
      </div>
    </Split>
  );
}

// ---------- 2. Lines ----------

function LinesView({ items, actions }: { items: ItemSummary[]; actions: TrialActions }) {
  const { stories, loose } = useMemo(() => storyGroups(items), [items]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const palette = ['var(--ks-main)', 'var(--ks-evidence)', 'var(--ks-example)', 'var(--ks-takeaway)', 'var(--teal)', 'var(--ks-caveat)'];
  const lines = [...stories, ...loose];
  return (
    <div className="tv-lines">
      <p className="tv-intro">
        Each story is a line and each article a stop. Big filled stops are worth reading, hollow ones only need the summary, dashed ones are
        probably not for you. Tap a stop's text for more.
      </p>
      {lines.map((L, n) => {
        const colour = L.key.startsWith('s:') ? palette[n % palette.length]! : 'var(--border-strong)';
        return (
          <section key={L.key} className="tv-line" style={{ ['--line' as string]: colour }}>
            <header className="tv-line__head">
              <span className="tv-line__swatch" />
              <span className="tv-line__name">{L.title}</span>
              <span className="tv-muted tv-small">
                {L.key.startsWith('s:') ? (L.followed ? 'followed · ' : 'story · ') : ''}
                {L.items.length} stop{L.items.length === 1 ? '' : 's'}
              </span>
            </header>
            {L.items.map((i, k) => {
              const b = band(i);
              const isOpen = open.has(i.id);
              const key = i.keyLines?.find((x) => x.kind === 'main' || x.kind === 'takeaway') ?? i.keyLines?.[0];
              const shared = L.key.startsWith('s:') ? null : (i.story?.title ?? null);
              return (
                <div key={i.id} className={`tv-stop tv-stop--${b}${i.readAt ? ' tv-done' : ''}`}>
                  <div className="tv-stop__rail" aria-hidden="true">
                    <span className={k === 0 ? 'off' : ''} />
                    <i />
                    <span className={k === L.items.length - 1 ? 'off' : ''} />
                  </div>
                  <div className="tv-stop__body">
                    <button
                      className="tv-stop__text"
                      onClick={() =>
                        setOpen((prev) => {
                          const next = new Set(prev);
                          if (next.has(i.id)) next.delete(i.id);
                          else next.add(i.id);
                          return next;
                        })
                      }
                      aria-expanded={isOpen}
                    >
                      <span className="tv-stop__meta">
                        {source(i)} · {minutes(i)} min <SumAll item={i} /> <Score item={i} />
                      </span>
                      <span className="tv-stop__title">{i.subject}</span>
                      {(b !== 'skip' || isOpen) && aiLine(i) && <span className="tv-stop__ai">{isOpen ? aiLine(i) : firstSentence(aiLine(i))}</span>}
                      {key && (b === 'read' || isOpen) && <KeyLine kind={key.kind} quote={key.quote} />}
                      {isOpen && (i.keyLines ?? []).filter((x) => x !== key).slice(0, 2).map((x, m) => <KeyLine key={m} kind={x.kind} quote={x.quote} />)}
                      {shared && <span className="tv-stop__change">Change here for {shared}</span>}
                    </button>
                    <span className="tv-stop__actions">
                      <Link to={`/item/${i.id}`} className="btn btn--small btn--primary">
                        Open
                      </Link>
                      <ReadButton item={i} actions={actions} small />
                    </span>
                  </div>
                </div>
              );
            })}
            <div className="tv-line__foot">
              <GroupRead items={L.items} actions={actions} label={L.title} text={`Mark the line read (${unreadOf(L.items).length})`} />
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---------- 3. Front page ----------

function Headline({ item, actions, size }: { item: ItemSummary; actions: TrialActions; size: 'lead' | 'big' | 'mid' }) {
  return (
    <div className={`tv-fp__head tv-fp__head--${size}${item.readAt ? ' tv-done' : ''}`}>
      <span className="tv-fp__meta">
        {source(item)} · {minutes(item)} min · <SumAll item={item} /> <Score item={item} />
      </span>
      <Link to={`/item/${item.id}`} className="tv-fp__title">
        {item.subject}
      </Link>
      <ReadButton item={item} actions={actions} small />
    </div>
  );
}

function FrontView({ items, actions }: { items: ItemSummary[]; actions: TrialActions }) {
  const [showLeft, setShowLeft] = useState(false);
  const plan = useMemo(() => {
    const sorted = [...items].sort((a, b) => interest(b) - interest(a));
    const leftOut = sorted.filter((i) => band(i) === 'skip');
    const keep = sorted.filter((i) => band(i) !== 'skip');
    const comics = keep.filter((i) => i.leadImage);
    const rest = keep.filter((i) => !i.leadImage);
    const { stories } = storyGroups(rest);
    const lead = rest.find((i) => i.story?.followed) ?? rest[0] ?? null;
    const leadStory = lead?.story ? stories.find((s) => s.key === `s:${lead.story!.id}`) : undefined;
    const used = new Set<string>([lead?.id ?? '', ...(leadStory?.items.map((i) => i.id) ?? [])]);
    // Beside the lead: strong single articles that aren't part of a story further down.
    const inStories = new Set(stories.flatMap((g) => g.items.map((i) => i.id)));
    const side = rest.filter((i) => !used.has(i.id) && !inStories.has(i.id) && band(i) === 'read').slice(0, 3);
    side.forEach((i) => used.add(i.id));
    // Everything else stays in stories all the way down: real stories, then articles
    // sharing a tag as a topic, then each remaining article as a story of its own.
    const blocks: (Story & { kind: 'story' | 'topic' | 'single' })[] = stories
      .filter((g) => g !== leadStory)
      .map((g) => ({ ...g, kind: 'story' as const }));
    blocks.forEach((g) => g.items.forEach((i) => used.add(i.id)));
    const left = rest.filter((i) => !used.has(i.id));
    const tagN = new Map<string, number>();
    for (const i of left) for (const t of i.tags) tagN.set(t, (tagN.get(t) ?? 0) + 1);
    for (const [tag] of [...tagN.entries()].filter((e) => e[1] > 1).sort((a, b) => b[1] - a[1])) {
      const group = left.filter((i) => !used.has(i.id) && i.tags.includes(tag));
      if (group.length < 2) continue;
      group.forEach((i) => used.add(i.id));
      blocks.push({ key: `t:${tag}`, title: `#${tag}`, followed: false, items: group, kind: 'topic' });
    }
    for (const i of left) if (!used.has(i.id)) blocks.push({ key: i.id, title: i.category ?? source(i), followed: false, items: [i], kind: 'single' });
    const rank = (g: Story) => (g.followed ? 1000 : 0) + Math.max(...g.items.map(interest)) + Math.min(6, g.items.length - 1);
    blocks.sort((a, b) => rank(b) - rank(a));
    return { lead, leadStory, side, blocks, comics, leftOut };
  }, [items]);
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const { lead } = plan;
  // Pictures (comics, charts) at full size, one at a time, spread through the paper:
  // one after every few stories, any left over at the end.
  const PICTURE_EVERY = 3;
  const picture = (i: ItemSummary) => (
    <figure key={`pic-${i.id}`} className={`tv-fp__picture${i.readAt ? ' tv-done' : ''}`}>
      <div className="tv-fp__label">
        {i.category ?? 'Picture'} · {source(i)}
      </div>
      <Link to={`/item/${i.id}`} className="tv-fp__title">
        {i.subject}
      </Link>
      <Link to={`/item/${i.id}`} className="tv-fp__picimg">
        <img src={i.leadImage!.src} alt={i.leadImage!.alt ?? i.subject} title={i.leadImage!.title ?? undefined} loading="lazy" referrerPolicy="no-referrer" />
      </Link>
      {i.leadImage!.title && <figcaption>{i.leadImage!.title}</figcaption>}
      <ReadButton item={i} actions={actions} small />
    </figure>
  );
  const picsAfter = (n: number) => ((n + 1) % PICTURE_EVERY === 0 ? plan.comics[(n + 1) / PICTURE_EVERY - 1] : undefined);
  const picsShown = Math.min(plan.comics.length, Math.floor(plan.blocks.length / PICTURE_EVERY));
  const leftoverPics = plan.comics.slice(picsShown);
  return (
    <div className="tv-fp">
      <div className="tv-fp__mast">
        <span className="tv-muted tv-small">{today}</span>
        <h2>The Morning Edition</h2>
        <span className="tv-muted tv-small">{items.length} articles</span>
      </div>
      {lead && (
        <div className={`tv-fp__top${plan.side.length ? '' : ' tv-fp__top--alone'}`}>
          <div className="tv-fp__lead">
            {plan.leadStory && (
              <span className="tv-fp__kicker">
                {lead.story!.followed ? 'Story you follow' : 'Story'} · {plan.leadStory.title} · {plan.leadStory.items.length} articles
              </span>
            )}
            <Headline item={lead} actions={actions} size="lead" />
            {aiLine(lead) && <p className="tv-fp__summary">{aiLine(lead)}</p>}
            {(lead.keyLines ?? []).slice(0, 3).map((k, n) => (
              <KeyLine key={n} kind={k.kind} quote={k.quote} />
            ))}
            {plan.leadStory && plan.leadStory.items.length > 1 && (
              <div className="tv-fp__more">
                <b>More:</b>{' '}
                {plan.leadStory.items
                  .filter((i) => i.id !== lead.id)
                  .map((i, n, all) => (
                    <span key={i.id}>
                      <Link to={`/item/${i.id}`} className={i.readAt ? 'tv-done' : ''}>
                        {source(i)}
                      </Link>{' '}
                      <span className="tv-muted">({BAND_LABEL[band(i)].toLowerCase()})</span>
                      {n < all.length - 1 ? ', ' : ''}
                    </span>
                  ))}
              </div>
            )}
          </div>
          {plan.side.length > 0 && (
            <div className="tv-fp__side">
              <div className="tv-fp__label">Also worth your time</div>
              {plan.side.map((i) => (
                <div key={i.id} className="tv-fp__sideitem">
                  <Headline item={i} actions={actions} size="mid" />
                  {aiLine(i) && <p className="tv-fp__blurb">{firstSentence(aiLine(i))}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="tv-fp__grid">
        {plan.blocks.map((g, n) => (
          <Fragment key={g.key}>
            <div className={`tv-fp__col${g.items.every((i) => i.readAt) ? ' tv-done' : ''}`}>
              <div className="tv-fp__label">
                {g.kind === 'story' ? `${g.followed ? 'Story you follow' : 'Story'} · ${g.title}` : g.kind === 'topic' ? `Topic · ${g.title}` : g.title}
              </div>
              <Headline item={g.items[0]!} actions={actions} size={n < 3 ? 'big' : 'mid'} />
              {aiLine(g.items[0]!) && <p className="tv-fp__blurb">{firstSentence(aiLine(g.items[0]!))}</p>}
              {band(g.items[0]!) === 'read' && g.items[0]!.keyLines?.[0] && (
                <KeyLine kind={g.items[0]!.keyLines[0].kind} quote={g.items[0]!.keyLines[0].quote} />
              )}
              {g.items.length > 1 && (
                <>
                  <div className="tv-fp__more">
                    <b>More:</b>{' '}
                    {g.items.slice(1).map((i, m, all) => (
                      <span key={i.id}>
                        <Link to={`/item/${i.id}`} className={i.readAt ? 'tv-done' : ''} title={i.subject}>
                          {g.kind === 'topic' ? i.subject : source(i)}
                        </Link>{' '}
                        <span className="tv-muted">({BAND_LABEL[band(i)].toLowerCase()})</span>
                        {m < all.length - 1 ? ', ' : ''}
                      </span>
                    ))}
                  </div>
                  <GroupRead items={g.items} actions={actions} label={g.title} text={`Mark the ${g.kind === 'topic' ? 'topic' : 'story'} read`} />
                </>
              )}
            </div>
            {picsAfter(n) && picture(picsAfter(n)!)}
          </Fragment>
        ))}
        {leftoverPics.map(picture)}
      </div>
      {plan.leftOut.length > 0 && (
        <div className="tv-fp__left">
          <div>
            <b>Left out of today's paper:</b> {plan.leftOut.length} probably not for you
            {showLeft ? '' : ` (${plan.leftOut.slice(0, 3).map(source).join(', ')}${plan.leftOut.length > 3 ? '…' : ''})`}.
          </div>
          <div className="tv-fp__leftbtns">
            <button className="btn btn--small btn--ghost" onClick={() => setShowLeft(!showLeft)}>
              {showLeft ? 'Hide them' : 'Show them'}
            </button>
            <GroupRead items={plan.leftOut} actions={actions} label="left out" text="Mark them read" />
          </div>
          {showLeft && (
            <div className="tv-fp__leftlist">
              {plan.leftOut.map((i) => (
                <Headline key={i.id} item={i} actions={actions} size="mid" />
              ))}
            </div>
          )}
        </div>
      )}
      <div className="tv-fp__done">
        <GroupRead items={items} actions={actions} label="today's paper" text="Done with today's paper (mark all read)" />
      </div>
    </div>
  );
}

// ---------- 4. Radar ----------

const RINGS: { band: Band; label: string; r: [number, number] }[] = [
  { band: 'read', label: 'Read now', r: [0, 27] },
  { band: 'summary', label: 'Summary is enough', r: [27, 54] },
  { band: 'glance', label: 'Glance', r: [54, 77] },
  { band: 'skip', label: 'Probably not for you', r: [77, 96] },
];

function RadarView({ items, actions }: { items: ItemSummary[]; actions: TrialActions }) {
  const peek = usePeek(items);
  const { cats, blips } = useMemo(() => {
    const count = new Map<string, number>();
    for (const i of items) count.set(i.category ?? 'Other', (count.get(i.category ?? 'Other') ?? 0) + 1);
    const top = [...count.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
    const cats = top.length > 6 ? [...top.slice(0, 5), 'Everything else'] : top;
    const catOf = (i: ItemSummary) => {
      const c = i.category ?? 'Other';
      return cats.includes(c) ? c : 'Everything else';
    };
    const seg = 360 / Math.max(cats.length, 1);
    const per = new Map<string, number>();
    const blips = [...items]
      .sort((a, b) => interest(b) - interest(a))
      .map((i) => {
        const c = cats.indexOf(catOf(i));
        const n = per.get(catOf(i)) ?? 0;
        per.set(catOf(i), n + 1);
        const ring = RINGS.find((r) => r.band === band(i))!;
        const s = interest(i);
        // Inside its ring: higher score sits further in.
        const within = ring.band === 'read' ? (100 - s) / 30 : ring.band === 'summary' ? (70 - s) / 22 : ring.band === 'glance' ? (48 - s) / 18 : 0.5;
        const r = Math.max(8, ring.r[0] + (ring.r[1] - ring.r[0]) * Math.min(0.9, Math.max(0.1, within)));
        const angle = ((c + 0.15 + ((n * 0.37) % 0.7)) * seg - 90) * (Math.PI / 180);
        return { i, x: 50 + (r / 2) * Math.cos(angle), y: 50 + (r / 2) * Math.sin(angle), size: 10 + Math.min(14, minutes(i) * 1.2), c };
      });
    return { cats, blips };
  }, [items]);
  const ringItems = (b: Band) => items.filter((i) => band(i) === b);
  const seg = 360 / Math.max(cats.length, 1);
  return (
    <Split open={!!peek.item} onClose={() => peek.setId(null)} peek={<Peek item={peek.item} actions={actions} onClose={() => peek.setId(null)} />}>
      <div className="tv-radar">
        <div className="tv-radar__disc">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            {[...RINGS].reverse().map((r) => (
              <circle key={r.band} cx="50" cy="50" r={r.r[1] / 2} className={`tv-ring tv-ring--${r.band}`} />
            ))}
            {cats.map((_, k) => {
              const a = (k * seg - 90) * (Math.PI / 180);
              return <line key={k} x1="50" y1="50" x2={50 + 48 * Math.cos(a)} y2={50 + 48 * Math.sin(a)} className="tv-spoke" />;
            })}
            <g className="tv-sweep">
              <path d="M50 50 L50 2 A48 48 0 0 1 74 8.4 Z" />
            </g>
          </svg>
          {cats.map((c, k) => {
            const a = ((k + 0.5) * seg - 90) * (Math.PI / 180);
            return (
              <span key={c} className="tv-radar__cat" style={{ left: `${50 + 46 * Math.cos(a)}%`, top: `${50 + 46 * Math.sin(a)}%` }}>
                {c}
              </span>
            );
          })}
          {blips.map((b) => (
            <button
              key={b.i.id}
              {...peek.bind(b.i)}
              className={`tv-blip tv-blip--${band(b.i)}${peek.item?.id === b.i.id ? ' tv-blip--on' : ''}${b.i.readAt ? ' tv-done' : ''}`}
              style={{ left: `${b.x}%`, top: `${b.y}%`, width: b.size, height: b.size, ['--c' as string]: `var(--radar-${b.c % 6})` }}
            />
          ))}
        </div>
        <div className="tv-radar__rings">
          {RINGS.map((r) => {
            const list = ringItems(r.band);
            return (
              <div key={r.band} className="tv-radar__ringrow">
                <span className={`tv-radar__key tv-radar__key--${r.band}`} />
                <span>
                  <b>{r.label}</b> · {unreadOf(list).length} unread · {sum(unreadOf(list), minutes)} min
                </span>
                {r.band !== 'read' && <GroupRead items={list} actions={actions} label={r.label} text="Mark ring read" />}
              </div>
            );
          })}
        </div>
      </div>
    </Split>
  );
}

// ---------- 5. Wall ----------

function WallView({ items, actions }: { items: ItemSummary[]; actions: TrialActions }) {
  const [by, setBy] = useState<'interest' | 'time'>('interest');
  const peek = usePeek(items);
  const groups = useMemo(() => {
    const m = new Map<string, ItemSummary[]>();
    for (const i of items) m.set(i.category ?? 'Other', [...(m.get(i.category ?? 'Other') ?? []), i]);
    const val = (i: ItemSummary) => Math.max(5, by === 'interest' ? interest(i) : Math.min(40, minutes(i)) * 6);
    return [...m.entries()]
      .map(([name, list]) => ({ name, list: [...list].sort((a, b) => val(b) - val(a)), total: sum(list, interest) / list.length }))
      .sort((a, b) => b.total - a.total)
      .map((g) => ({ ...g, val }));
  }, [items, by]);
  return (
    <Split open={!!peek.item} onClose={() => peek.setId(null)} peek={<Peek item={peek.item} actions={actions} onClose={() => peek.setId(null)} />}>
      <div className="tv-bar">
        <span className="tv-muted tv-small">Size by</span>
        <button className={`tv-seg${by === 'interest' ? ' tv-seg--on' : ''}`} onClick={() => setBy('interest')}>
          Likely interest
        </button>
        <button className={`tv-seg${by === 'time' ? ' tv-seg--on' : ''}`} onClick={() => setBy('time')}>
          Reading time
        </button>
        <span className="tv-muted tv-small tv-bar__hint">{peek.hover ? 'Hover to peek, click to open' : 'Tap to peek'}</span>
      </div>
      <div className="tv-wall">
        {groups.map((g, gi) => (
          <section key={g.name} className="tv-wall__group" style={{ ['--c' as string]: `var(--radar-${gi % 6})` }}>
            <header className="tv-wall__head">
              <span>{g.name}</span>
              <GroupRead items={g.list.filter((i) => band(i) === 'skip' || band(i) === 'glance')} actions={actions} label={`pale ${g.name}`} text="Sweep the pale ones" />
            </header>
            <div className="tv-wall__tiles">
              {g.list.map((i) => {
                const v = g.val(i);
                const b = band(i);
                const heat = interest(i) / 100;
                const key = i.keyLines?.[0];
                return (
                  <div
                    key={i.id}
                    className={`tv-tile tv-tile--${b}${peek.item?.id === i.id ? ' tv-tile--on' : ''}${i.readAt ? ' tv-done' : ''}`}
                    style={{ flex: `${v} 1 ${Math.round(v * 2.4)}px`, ['--heat' as string]: `${Math.round(12 + 70 * heat * heat)}%` }}
                  >
                    <button className="tv-tile__body" {...peek.bind(i)}>
                      <span className="tv-tile__meta">
                        {source(i)} · {minutes(i)} min · {interest(i)} <SumAll item={i} />
                      </span>
                      <span className="tv-tile__title">{i.subject}</span>
                      {(b === 'read' || b === 'summary') && aiLine(i) && <span className="tv-tile__ai">{firstSentence(aiLine(i))}</span>}
                      {b === 'read' && key && (
                        <span className="tv-tile__key">
                          <KeyLine kind={key.kind} quote={key.quote} />
                        </span>
                      )}
                    </button>
                    <ReadButton item={i} actions={actions} small />
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </Split>
  );
}

// ---------- 6. River ----------

function RiverView({ items, actions }: { items: ItemSummary[]; actions: TrialActions }) {
  const [off, setOff] = useState<Set<KeyKind>>(new Set());
  const { groups, without, counts } = useMemo(() => {
    const { stories, loose } = storyGroups(items);
    const single = loose.flatMap((g) => g.items.map((i) => ({ key: i.id, title: i.subject, followed: false, items: [i] })));
    const all = [...stories, ...single].filter((g) => g.items.some((i) => i.keyLines?.length));
    const without = items.filter((i) => !i.keyLines?.length);
    const counts = new Map<KeyKind, number>();
    for (const i of items) for (const k of i.keyLines ?? []) counts.set(k.kind, (counts.get(k.kind) ?? 0) + 1);
    return { groups: all, without, counts };
  }, [items]);
  return (
    <div className="tv-river">
      <p className="tv-intro">
        No headlines and no cards: just the coloured key sentences from each unread, grouped by story. Read the river and open an article only
        when a line hooks you.
      </p>
      <div className="tv-bar">
        {KEY_KINDS.map((k) => (
          <button
            key={k}
            className={`tv-kindchip${off.has(k) ? ' tv-kindchip--off' : ''}`}
            style={{ ['--k' as string]: kindDot(k) }}
            aria-pressed={!off.has(k)}
            onClick={() =>
              setOff((prev) => {
                const next = new Set(prev);
                if (next.has(k)) next.delete(k);
                else next.add(k);
                return next;
              })
            }
          >
            {KIND_NAME[k]} {counts.get(k) ?? 0}
          </button>
        ))}
      </div>
      {groups.length === 0 && (
        <div className="empty">
          <h2>No key sentences yet</h2>
          <p>Key sentences come from the PC helper. Turn them on in Settings › PC helper and AI › Key sentences, then give it a little while.</p>
        </div>
      )}
      {groups.map((g) => {
        const lines = g.items.flatMap((i) => (i.keyLines ?? []).slice(0, 6).map((k) => ({ ...k, i })));
        const best = [...g.items].sort((a, b) => (b.keyLines?.filter((k) => k.kind === 'takeaway').length ?? 0) - (a.keyLines?.filter((k) => k.kind === 'takeaway').length ?? 0) || interest(b) - interest(a))[0]!;
        const allRead = g.items.every((i) => i.readAt);
        return (
          <section key={g.key} className={`tv-river__group${allRead ? ' tv-done' : ''}`}>
            <header className="tv-river__head">
              <span>{g.items.length > 1 ? g.title : `${source(g.items[0]!)} · ${g.title}`}</span>
              <span className="tv-muted">
                {g.items.length > 1 ? `${g.items.length} articles · ` : ''}
                {sum(g.items, minutes)} min
              </span>
            </header>
            {lines
              .filter((l) => !off.has(l.kind))
              .map((l, n) => (
                <div key={n} className="tv-river__line">
                  <span className="tv-key__bar" style={{ background: kindDot(l.kind) }} />
                  <div>
                    <div className="tv-river__quote">{l.quote}</div>
                    <div className="tv-small tv-muted">
                      <b style={{ color: kindDot(l.kind) }}>{KIND_NAME[l.kind]}</b> · {source(l.i)}
                    </div>
                  </div>
                </div>
              ))}
            <div className="tv-river__actions">
              <Link to={`/item/${best.id}`} className="btn btn--small btn--primary">
                Open {g.items.length > 1 ? source(best) : 'it'}
              </Link>
              <GroupRead items={g.items} actions={actions} label={g.title} text="Got the gist, mark read" />
            </div>
          </section>
        );
      })}
      {without.length > 0 && (
        <div className="tv-river__without">
          <b>Nothing to skim in {without.length}:</b> no key sentences yet.
          {without.slice(0, 12).map((i) => (
            <div key={i.id} className={`tv-river__plain${i.readAt ? ' tv-done' : ''}`}>
              <Link to={`/item/${i.id}`}>{i.subject}</Link> <span className="tv-muted">({source(i)})</span>
              <ReadButton item={i} actions={actions} small />
            </div>
          ))}
          {without.length > 12 && <div className="tv-muted tv-small">+{without.length - 12} more</div>}
        </div>
      )}
    </div>
  );
}

// ---------- the switcher ----------

export function TrialViewBar({ view, onChange }: { view: TrialView; onChange: (v: TrialView) => void }) {
  return (
    <div className="tv-switch" role="group" aria-label="Try another inbox view">
      <span className="tv-switch__label">Try a view</span>
      {TRIAL_VIEWS.map((t) => (
        <button key={t.id} className={`tv-switch__btn${view === t.id ? ' tv-switch__btn--on' : ''}`} aria-pressed={view === t.id} title={t.hint} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function TrialViews({ view, items, actions }: { view: Exclude<TrialView, 'list'>; items: ItemSummary[]; actions: TrialActions }) {
  const hint = TRIAL_VIEWS.find((t) => t.id === view)?.hint;
  return (
    <div className={`tv tv--${view}`}>
      <div className="tv-trialnote">
        <b>Trial view:</b> {hint}. Switch back to List any time.
      </div>
      {view === 'web' && <WebView items={items} actions={actions} />}
      {view === 'lines' && <LinesView items={items} actions={actions} />}
      {view === 'front' && <FrontView items={items} actions={actions} />}
      {view === 'radar' && <RadarView items={items} actions={actions} />}
      {view === 'wall' && <WallView items={items} actions={actions} />}
      {view === 'river' && <RiverView items={items} actions={actions} />}
    </div>
  );
}
