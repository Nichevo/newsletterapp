import {
  ESTAB_SIDES,
  LEAN_SIDES,
  SIDE_NAMES,
  estabLabel,
  leanLabel,
  type BalanceDays,
  type BalanceStats,
  type Split3,
} from '@newsletterapp/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { goBack } from '../back';
import { api } from '../api';
import { estabColour, leanColour, SIDE_COLOUR, useBiasMap } from '../bias';
import { BiasLegend, SplitBar } from '../components/Bias';
import { RangeSwitch } from '../components/BarChart';
import { StatsTabs } from '../components/StatsTabs';
import { agoText } from '../format';
import { IconBack } from '../icons';

const sum = (s: Split3) => s[0] + s[1] + s[2];
const pct = (n: number, of: number) => (of > 0 ? Math.round((100 * n) / of) : 0);

/** "62% centre, 24% left, 14% right", biggest first. */
function shares(s: Split3, sides: readonly string[]): string {
  const total = sum(s);
  if (total <= 0) return 'nothing yet';
  return sides
    .map((side, i) => [side, pct(s[i]!, total)] as const)
    .sort((a, b) => b[1] - a[1])
    .map(([side, p]) => `${p}% ${SIDE_NAMES[side as keyof typeof SIDE_NAMES].toLowerCase()}`)
    .join(', ');
}

/** The finding in one line: where your reading sits against what arrived. */
function headline(d: BalanceStats): string {
  const r = d.centre.read;
  const a = d.centre.arrived;
  if (!r || !a) return 'Not enough rated reading yet';
  const dl = r.lean - a.lean;
  const de = r.estab - a.estab;
  const lean = Math.abs(dl) < 0.15 ? null : dl < 0 ? 'to the left of' : 'to the right of';
  const estab = Math.abs(de) < 0.15 ? null : de < 0 ? 'more anti-establishment than' : 'more pro-establishment than';
  if (!lean && !estab) return 'You read about the same balance as what arrives';
  const size = Math.max(Math.abs(dl), Math.abs(de)) >= 0.5 ? 'quite a bit' : 'a little';
  return `You read ${size} ${[lean, estab].filter(Boolean).join(' and ')} what arrives`;
}

/** Statistics > Balance: is your reading tilting one way, and is that your inbox or your choices? */
export function BalanceStatsPage() {
  const navigate = useNavigate();
  const map = useBiasMap();
  const [days, setDays] = useState<BalanceDays>(30);
  const [data, setData] = useState<BalanceStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    api
      .balanceStats(days)
      .then(setData)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load'));
  }, [days]);

  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar__titles" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <button className="iconbtn" aria-label="Back" onClick={() => goBack(navigate)}>
            <IconBack />
          </button>
          <h1>Statistics</h1>
        </div>
      </header>
      <StatsTabs current="balance" />

      <div className="section">
        <RangeSwitch
          value={days}
          options={[
            [7, '7 days'],
            [30, '30 days'],
            [90, '90 days'],
          ]}
          onChange={setDays}
          label="Period"
        />
      </div>

      {map && !map.settings.enabled && (
        <p className="hint">
          Lean and establishment ratings are off. Switch them on in <Link to="/settings/ai">Settings &gt; PC helper and AI</Link>.
        </p>
      )}
      {error && <div className="error">{error}</div>}
      {!data && !error && <div className="spinner">Loading…</div>}
      {data && (
        <>
          <div className="section">
            <section className="card balancehead">
              <h2>{headline(data)}</h2>
              {data.centre.read && data.centre.arrived && (
                <p className="hint">
                  Your reading sits at {data.centre.read.lean.toFixed(1)} on lean and {data.centre.read.estab.toFixed(1)} on establishment (1 to 5). What arrived sits at{' '}
                  {data.centre.arrived.lean.toFixed(1)} and {data.centre.arrived.estab.toFixed(1)}.
                </p>
              )}
              <Compass data={data} />
              <div className="biaslegend">
                <span>
                  <i style={{ background: 'var(--teal)' }} />
                  What you read
                </span>
                <span>
                  <i style={{ background: 'var(--border-strong)' }} />
                  What arrived
                </span>
                <span>Bigger dot = more articles</span>
              </div>
              <p className="hint">
                {data.arrived} articles from rated sources arrived in the last {data.days} days. Reads count by how far you went: a full read or a keep counts 1,
                the summary half, a glance a quarter, skipped nothing. Left out: {data.notRated} from sources not rated yet, {data.notPolitical} from Not political ones.
              </p>
            </section>
          </div>

          <div className="section">
            <span className="label">Lean: arrived and read</span>
            <section className="card biascard">
              <div className="biasrow">
                <span>Arrived</span>
                <SplitBar kind="lean" parts={data.lean.arrived} />
              </div>
              <div className="biasrow">
                <span>Read</span>
                <SplitBar kind="lean" parts={data.lean.read} />
              </div>
              <span className="hint">You read {shares(data.lean.read, LEAN_SIDES)}. What arrived: {shares(data.lean.arrived, LEAN_SIDES)}.</span>
            </section>
          </div>

          <div className="section">
            <span className="label">Establishment: arrived and read</span>
            <section className="card biascard">
              <div className="biasrow">
                <span>Arrived</span>
                <SplitBar kind="estab" parts={data.estab.arrived} />
              </div>
              <div className="biasrow">
                <span>Read</span>
                <SplitBar kind="estab" parts={data.estab.read} />
              </div>
              <span className="hint">You read {shares(data.estab.read, ESTAB_SIDES)}. What arrived: {shares(data.estab.arrived, ESTAB_SIDES)}.</span>
            </section>
          </div>

          <div className="section">
            <span className="label">Your reading, last 12 weeks</span>
            <section className="card biascard">
              <WeekBars weeks={data.weeks} kind="lean" />
              <WeekBars weeks={data.weeks} kind="estab" />
              <div className="inline" style={{ justifyContent: 'space-between' }}>
                <span className="hint">12 weeks ago</span>
                <span className="hint">This week</span>
              </div>
              <BiasLegend />
            </section>
          </div>

          {data.pulls.length > 0 && (
            <div className="section">
              <span className="label">Pulling you one way</span>
              <section className="card">
                {data.pulls.map((p) => (
                  <Link key={`${p.side}-${p.sourceId}`} to={`/source/${p.sourceId}`} className="cardrow">
                    <div className="cardrow__main">
                      <span className="cardrow__title">
                        <i className="pill__dot" style={{ background: leanColour(p.lean) }} />
                        <i className="pill__dot" style={{ background: estabColour(p.estab) }} />
                        {p.name}
                      </span>
                      <span className="cardrow__sub">
                        {p.share}% of your {SIDE_NAMES[p.side].toLowerCase()} reading · {leanLabel(p.lean)}, {estabLabel(p.estab).toLowerCase()}
                      </span>
                    </div>
                  </Link>
                ))}
              </section>
            </div>
          )}

          <div className="section">
            <span className="label">Stories only one side covered (last 2 weeks)</span>
            <section className="card">
              {data.blindSpots.length === 0 && <p className="hint">None: every recent story with 3 or more rated sources had both sides covering it.</p>}
              {data.blindSpots.map((b) => (
                <Link key={b.storyId} to={`/story/${b.storyId}`} className="cardrow">
                  <div className="cardrow__main">
                    <span className="cardrow__title">{b.title}</span>
                    <span className="cardrow__sub">
                      {b.missing[0]!.toUpperCase() + b.missing.slice(1)} · {b.sources} rated sources · {agoText(b.lastAt)}
                    </span>
                  </div>
                </Link>
              ))}
            </section>
          </div>

          {data.categories.length > 0 && (
            <div className="section">
              <span className="label">Lean of what you read, by category</span>
              <section className="card biascard">
                {data.categories.map((c) => (
                  <div key={c.name} className="biasrow">
                    <span>{c.name}</span>
                    <SplitBar kind="lean" parts={c.lean} />
                  </div>
                ))}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function WeekBars({ weeks, kind }: { weeks: BalanceStats['weeks']; kind: 'lean' | 'estab' }) {
  const sides = kind === 'lean' ? LEAN_SIDES : ESTAB_SIDES;
  return (
    <div className="biasrow biasrow--weeks">
      <span>{kind === 'lean' ? 'Lean' : 'Establishment'}</span>
      <div className="weekbars">
        {weeks.map((w) => {
          const parts = w[kind];
          const total = sum(parts);
          return (
            <div key={w.start} className="weekbars__col" title={`Week of ${new Date(w.start).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}: ${shares(parts, sides)}`}>
              {total > 0 ? (
                [...sides].reverse().map((s) => {
                  const i = (sides as readonly string[]).indexOf(s);
                  return parts[i]! > 0 ? <span key={s} style={{ flex: parts[i], background: SIDE_COLOUR[s] }} /> : null;
                })
              ) : (
                <span className="weekbars__none" />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Left-right across, anti-pro establishment up the side; grey dots for what arrived, teal for what you read. */
function Compass({ data }: { data: BalanceStats }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.min(420, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const m = 30;
  const x = (v: number) => m + ((v - 1) / 4) * (w - 2 * m);
  const y = (v: number) => w - m - ((v - 1) / 4) * (w - 2 * m);
  const maxA = Math.max(1, ...data.cloud.map((p) => p.arrived));
  const maxR = Math.max(1, ...data.cloud.map((p) => p.read));
  const r = (n: number, max: number) => 3 + Math.sqrt(n / max) * 16;
  const grid = [1, 2, 3, 4, 5];
  return (
    <div ref={ref} className="compass">
      <svg width={w} height={w} viewBox={`0 0 ${w} ${w}`} role="img" aria-label="Compass: lean across, establishment up and down, what you read against what arrived">
        <rect x={m} y={m} width={w - 2 * m} height={w - 2 * m} rx={8} fill="var(--bg)" stroke="var(--border)" />
        {grid.map((v) => (
          <g key={v}>
            <line x1={x(v)} y1={m} x2={x(v)} y2={w - m} stroke={v === 3 ? 'var(--border-strong)' : 'var(--border)'} />
            <line x1={m} y1={y(v)} x2={w - m} y2={y(v)} stroke={v === 3 ? 'var(--border-strong)' : 'var(--border)'} />
          </g>
        ))}
        {data.cloud.map((p) => (
          <circle key={`a${p.lean}:${p.estab}`} cx={x(p.lean)} cy={y(p.estab)} r={r(p.arrived, maxA)} fill="var(--border-strong)" opacity={0.55} />
        ))}
        {data.cloud
          .filter((p) => p.read > 0)
          .map((p) => (
            <circle key={`r${p.lean}:${p.estab}`} cx={x(p.lean)} cy={y(p.estab)} r={r(p.read, maxR) * 0.85} fill="var(--teal)" opacity={0.75} />
          ))}
        {data.centre.arrived && (
          <circle cx={x(data.centre.arrived.lean)} cy={y(data.centre.arrived.estab)} r={7} fill="var(--surface)" stroke="var(--muted)" strokeWidth={3}>
            <title>What arrived, on average</title>
          </circle>
        )}
        {data.centre.read && (
          <circle cx={x(data.centre.read.lean)} cy={y(data.centre.read.estab)} r={8} fill="var(--surface)" stroke="var(--teal)" strokeWidth={4}>
            <title>Your reading, on average</title>
          </circle>
        )}
        <text x={m + 4} y={y(3) - 6} fontSize={12} fontWeight={600} fill="var(--bias-left)">
          Left
        </text>
        <text x={w - m - 4} y={y(3) - 6} fontSize={12} fontWeight={600} fill="var(--bias-right)" textAnchor="end">
          Right
        </text>
        <text x={w / 2} y={m - 10} fontSize={12} fontWeight={600} fill="var(--bias-pro)" textAnchor="middle">
          Pro-establishment
        </text>
        <text x={w / 2} y={w - m + 20} fontSize={12} fontWeight={600} fill="var(--bias-anti)" textAnchor="middle">
          Anti-establishment
        </text>
      </svg>
      <span className="hint">Ring with teal edge: your reading on average. Grey ring: what arrived on average.</span>
    </div>
  );
}
