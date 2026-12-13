import {
  BIAS_TILT,
  ESTAB_SIDES,
  LEAN_SIDES,
  SIDE_NAMES,
  blindSpot,
  estabLabel,
  estabSide,
  leanLabel,
  leanSide,
  type ItemBiasHint,
  type SourceBiasDetail,
  type Split3,
} from '@newsletterapp/shared';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { biasTitle, estabColour, leanColour, refreshBias, SIDE_COLOUR, useBiasMap } from '../bias';

/** Two small dots beside a source name: lean, then establishment. Nothing for unrated or Not political sources. */
export function BiasDots({ sourceId, tilt }: { sourceId: string | null; tilt?: 'left' | 'right' | 'anti' | 'pro' }) {
  const map = useBiasMap();
  if (!sourceId || !map?.settings.enabled || !map.settings.inboxDots) return null;
  const r = map.sources[sourceId];
  if (!r) return null;
  const [lean, estab] = r;
  return (
    <span className="biasdots" title={biasTitle(lean, estab) + (tilt ? `. This article tilts further ${tilt === 'anti' || tilt === 'pro' ? `${tilt}-establishment` : tilt}` : '')}>
      <i style={{ background: leanColour(lean) }} />
      <i style={{ background: estabColour(estab) }} />
      {tilt && (
        <b className="biasdots__tilt" style={{ color: SIDE_COLOUR[tilt] }} aria-label={`Tilts ${tilt}`}>
          ▲
        </b>
      )}
    </span>
  );
}

/** One scale: a coloured track with a dot for the rating in use and a dashed ring for a public rating. */
export function BiasScale({ kind, value, refValue }: { kind: 'lean' | 'estab'; value: number | null; refValue?: number | null }) {
  const pos = (v: number) => `${((v - 1) / 4) * 100}%`;
  return (
    <div className="biasscale">
      <div className="biasscale__top">
        <b>{kind === 'lean' ? 'Lean' : 'Establishment'}</b>
        <span>{value === null ? 'Not rated' : `${kind === 'lean' ? leanLabel(value) : estabLabel(value)} · ${value.toFixed(1)}`}</span>
      </div>
      <div className={`biasscale__track biasscale__track--${kind}`}>
        {refValue != null && <i className="biasscale__ref" style={{ left: pos(refValue) }} />}
        {value !== null && <i style={{ left: pos(value) }} />}
      </div>
      <div className="biasscale__ends">
        <span>{kind === 'lean' ? 'Left' : 'Anti'}</span>
        <span>{kind === 'lean' ? 'Right' : 'Pro'}</span>
      </div>
    </div>
  );
}

/** A bar split into the three sides, sized by the numbers given. */
export function SplitBar({ kind, parts }: { kind: 'lean' | 'estab'; parts: Split3 }) {
  const total = parts[0] + parts[1] + parts[2];
  const sides = kind === 'lean' ? LEAN_SIDES : ESTAB_SIDES;
  if (total <= 0) return <div className="splitbar splitbar--empty" />;
  return (
    <div className="splitbar" role="img" aria-label={sides.map((s, i) => `${SIDE_NAMES[s]} ${Math.round((parts[i]! / total) * 100)}%`).join(', ')}>
      {sides.map((s, i) => (parts[i]! > 0 ? <span key={s} style={{ flex: parts[i], background: SIDE_COLOUR[s] }} title={`${SIDE_NAMES[s]}: ${Math.round((parts[i]! / total) * 100)}%`} /> : null))}
    </div>
  );
}

export function BiasLegend() {
  return (
    <div className="biaslegend">
      {(['left', 'centre', 'right', 'anti', 'pro'] as const).map((s) => (
        <span key={s}>
          <i style={{ background: SIDE_COLOUR[s] }} />
          {s === 'anti' ? 'Anti-establishment' : s === 'pro' ? 'Pro-establishment' : SIDE_NAMES[s]}
        </span>
      ))}
    </div>
  );
}

/** "Who's covering this": the story's rated sources split by both scales, with a banner for a blind spot. */
export function StoryBias({ sourceIds, title }: { sourceIds: (string | null | undefined)[]; title: string }) {
  const map = useBiasMap();
  if (!map?.settings.enabled) return null;
  const ids = [...new Set(sourceIds.filter((s): s is string => Boolean(s)))];
  const rated = ids.map((id) => map.sources[id]).filter((v): v is [number, number] => Boolean(v));
  if (!rated.length) return null;
  const lean: Split3 = [0, 0, 0];
  const estab: Split3 = [0, 0, 0];
  for (const [l, e] of rated) {
    lean[LEAN_SIDES.indexOf(leanSide(l))]! += 1;
    estab[ESTAB_SIDES.indexOf(estabSide(e))]! += 1;
  }
  const missing = blindSpot(rated);
  return (
    <div className="section">
      {missing && (
        <div className="biaswarn">
          <b>Blind spot: {missing}</b>
          All {rated.length} rated sources covering this sit on one side.{' '}
          <a href={`https://news.google.com/search?q=${encodeURIComponent(title)}`} target="_blank" rel="noreferrer">
            Look for other coverage
          </a>
        </div>
      )}
      <span className="label">Who’s covering this</span>
      <section className="card biascard">
        <div className="biasrow">
          <span>Lean</span>
          <SplitBar kind="lean" parts={lean} />
        </div>
        <div className="biasrow">
          <span>Establishment</span>
          <SplitBar kind="estab" parts={estab} />
        </div>
        <span className="hint">
          {rated.length} of {ids.length} sources rated.
        </span>
        <BiasLegend />
      </section>
    </div>
  );
}

const STEPS = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];

/** The source page's card: both scales, who rated it and why, and your say. */
export function SourceBiasCard({ sourceId }: { sourceId: string }) {
  const [d, setD] = useState<SourceBiasDetail | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = () => api.sourceBias(sourceId).then(setD).catch(() => undefined);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);
  if (!d || !d.settings.enabled) return null;

  async function save(input: Parameters<typeof api.setSourceBias>[1]) {
    setBusy(true);
    await api.setSourceBias(sourceId, input).catch(() => undefined);
    await load();
    refreshBias();
    setBusy(false);
  }
  async function rate() {
    setBusy(true);
    await api.rateSourceBias(sourceId).catch(() => undefined);
    await load();
    setBusy(false);
  }

  const yours = d.you.lean !== null || d.you.estab !== null || d.you.political !== null;
  return (
    <section className="card biascard">
      <div className="inline" style={{ justifyContent: 'space-between' }}>
        <span className="label">Lean and establishment</span>
        {d.status === 'waiting' && <span className="hint">Waiting for your PC</span>}
      </div>
      {d.political === false ? (
        <p className="hint">Not political: this source stays out of the lean and establishment figures{d.you.political === false ? ' (your say)' : ''}.</p>
      ) : (
        <>
          <BiasScale kind="lean" value={d.lean} refValue={d.ref?.lean} />
          <BiasScale kind="estab" value={d.estab} />
        </>
      )}
      {d.ai && (
        <p className="hint">
          {d.ai.political ? (
            <>
              Your PC rated it {d.ai.lean !== null ? leanLabel(d.ai.lean).toLowerCase() : ''} ({d.ai.lean?.toFixed(1)}),{' '}
              {d.ai.estab !== null ? estabLabel(d.ai.estab).toLowerCase() : ''} ({d.ai.estab?.toFixed(1)})
            </>
          ) : (
            'Your PC said Not political'
          )}{' '}
          on {new Date(d.ai.ratedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
          {d.ai.posts ? ` from ${d.ai.posts} recent posts` : ''}
          {d.ai.model ? ` (${d.ai.model})` : ''}
          {d.ai.conf ? `, ${d.ai.conf} confidence` : ''}.{d.ref ? ` ${d.ref.name} says ${leanLabel(d.ref.lean).toLowerCase()} (dashed ring).` : ''}
          {yours ? ' Your own say is in use where you set one.' : ''}
        </p>
      )}
      {d.ai?.why && (
        <p className="hint">
          <b>Why:</b> {d.ai.why}
        </p>
      )}
      {d.articles.n > 0 && d.articles.lean !== null && d.articles.estab !== null && (
        <p className="hint">
          Its articles' own hints average {d.articles.lean.toFixed(1)} lean and {d.articles.estab.toFixed(1)} establishment ({d.articles.n} rated).
          {d.lean !== null && Math.abs(d.articles.lean - d.lean) >= 1 ? ' That is quite far from the source rating; worth a look.' : ''}
        </p>
      )}
      {!d.ai && d.status === 'not_rated' && <p className="hint">Rated once it has a few summarised posts, or now with Rate now.</p>}
      {d.status === 'failed' && d.error && <p className="hint">Rating failed: {d.error}</p>}
      <div className="inline" style={{ flexWrap: 'wrap', gap: 8 }}>
        <button className="btn btn--small btn--ghost" aria-pressed={editing} onClick={() => setEditing((v) => !v)}>
          {editing ? 'Done' : 'Change'}
        </button>
        <button className="btn btn--small btn--ghost" disabled={busy} onClick={() => void save({ political: d.political === false ? null : false })}>
          {d.political === false ? 'It is political' : 'Not political'}
        </button>
        <button className="btn btn--small btn--ghost" disabled={busy || d.status === 'waiting'} onClick={() => void rate()}>
          {d.ai ? 'Rate again now' : 'Rate now'}
        </button>
      </div>
      {editing && (
        <div className="biasedit">
          {(['lean', 'estab'] as const).map((k) => (
            <label key={k} className="field">
              <span>{k === 'lean' ? 'Lean (1 left, 5 right)' : 'Establishment (1 anti, 5 pro)'}</span>
              <select
                value={d.you[k] === null ? '' : String(d.you[k])}
                disabled={busy}
                onChange={(e) => void save({ [k]: e.target.value === '' ? null : Number(e.target.value), ...(d.political === false ? { political: true } : {}) })}
              >
                <option value="">Go with your PC's</option>
                {STEPS.map((v) => (
                  <option key={v} value={v}>
                    {v} · {k === 'lean' ? leanLabel(v) : estabLabel(v)}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <span className="hint">Your say always wins: the PC never changes it, even when it rates the source again.</span>
        </div>
      )}
    </section>
  );
}

const tiltText = (h: ItemBiasHint, source: string) => {
  const parts: string[] = [];
  if (h.tilt.lean !== null && Math.abs(h.tilt.lean) >= BIAS_TILT) parts.push(`further ${h.tilt.lean < 0 ? 'left' : 'right'}`);
  if (h.tilt.estab !== null && Math.abs(h.tilt.estab) >= BIAS_TILT) parts.push(`more ${h.tilt.estab < 0 ? 'anti' : 'pro'}-establishment`);
  return parts.length ? `This article leans ${parts.join(' and ')} than ${source} usually does` : null;
};

/** The reader's chips under the source name, and the article's own hint when it tilts further than its source. */
export function ReaderBias({ itemId, sourceId, sourceName }: { itemId: string; sourceId: string | null; sourceName: string }) {
  const map = useBiasMap();
  const [hint, setHint] = useState<ItemBiasHint | null>(null);
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState(false);
  useEffect(() => {
    setHint(null);
    setOpen(false);
    setWords(false);
    api
      .itemBias(itemId)
      .then(setHint)
      .catch(() => undefined);
  }, [itemId]);
  if (!map?.settings.enabled) return null;
  const r = sourceId ? map.sources[sourceId] : undefined;
  const tilt = hint && !hint.wrong ? tiltText(hint, sourceName) : null;
  // Without a source rating, an article hint that isn't central is still worth showing.
  const loose = hint && !hint.wrong && !r && (Math.abs(hint.lean - 3) >= BIAS_TILT || Math.abs(hint.estab - 3) >= BIAS_TILT);
  if (!r && !tilt && !loose) return null;

  async function wrong() {
    if (!hint) return;
    setHint({ ...hint, wrong: true });
    await api.itemBiasWrong(itemId, true).catch(() => undefined);
  }

  return (
    <div className="readerbias">
      {r && (
        <button className="readerbias__chips" onClick={() => setOpen((v) => !v)} aria-expanded={open} title="What these mean">
          <span className="chip chip--outline">
            <i style={{ background: leanColour(r[0]) }} />
            {leanLabel(r[0])}
          </span>
          <span className="chip chip--outline">
            <i style={{ background: estabColour(r[1]) }} />
            {estabLabel(r[1])}
          </span>
        </button>
      )}
      {open && r && (
        <p className="hint">
          {sourceName} is rated {leanLabel(r[0]).toLowerCase()} ({r[0].toFixed(1)} of 5) and {estabLabel(r[1]).toLowerCase()} ({r[1].toFixed(1)} of 5). The source page
          says why and lets you change it.
        </p>
      )}
      {(tilt || loose) && hint && (
        <div className="readerbias__hint">
          <b>{tilt ?? `This article reads ${leanLabel(hint.lean).toLowerCase()} and ${estabLabel(hint.estab).toLowerCase()}`}</b>
          {hint.why && <span className="hint">Your PC: {hint.why}</span>}
          {words && hint.loaded.length > 0 && (
            <div className="pills">
              {hint.loaded.map((w) => (
                <span key={w} className="chip chip--loaded">
                  {w}
                </span>
              ))}
            </div>
          )}
          <div className="inline" style={{ gap: 8, flexWrap: 'wrap' }}>
            {hint.loaded.length > 0 && (
              <button className="btn btn--small btn--ghost" aria-pressed={words} onClick={() => setWords((v) => !v)}>
                {words ? 'Hide loaded words' : `Show ${hint.loaded.length} loaded word${hint.loaded.length === 1 ? '' : 's'}`}
              </button>
            )}
            <button className="btn btn--small btn--ghost" onClick={() => void wrong()}>
              Not right
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
