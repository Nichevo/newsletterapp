import { EXPIRY_PRACTICE_DAYS, type ExpiryMode, type ExpiryOverview, type ExpirySettings, type Source } from '@newsletterapp/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { goBack } from '../back';
import { Help } from '../components/Help';
import { IconBack } from '../icons';

const DAY = 86_400_000;

const MODES: [ExpiryMode, string][] = [
  ['off', 'Off'],
  ['practice', 'Practice'],
  ['on', 'On'],
];
const MODE_NOTE: Record<ExpiryMode, string> = {
  off: 'Everything stays until you deal with it.',
  practice: 'Nothing leaves the inbox yet. The app only notes what would have gone, and how many of those you went on to open.',
  on: 'Unread news that has waited its days moves to Expired overnight. It never counts as read, and you can put any of it back.',
};
const DAYS: [ExpirySettings['days'], string][] = [
  [3, '3 days'],
  [7, '1 week'],
  [14, '2 weeks'],
];
const STAYS = [
  'Information: guides, essays, analysis, research, maps, charts, comics',
  'Anything the PC isn’t sure about, or hasn’t summarised',
  'Saved, starred or highlighted, tagged by you, or set to come back',
  'Marked Likely interesting, except from sources you only skim',
  'Stories you follow',
  'Sources you usually read in full, or set to always keep',
  'Pages you added yourself',
];

/** Settings > Reading > Expiring news. */
export function ExpirySettingsPage({ onChanged }: { onChanged: () => void }) {
  const navigate = useNavigate();
  const [o, setO] = useState<ExpiryOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sources, setSources] = useState<Source[] | null>(null);
  const [find, setFind] = useState('');

  const load = useCallback(async () => {
    try {
      setO(await api.expiryOverview());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function save(patch: Partial<ExpirySettings>) {
    if (!o) return;
    const settings = { ...o.settings, ...patch };
    setO({ ...o, settings });
    setError(null);
    try {
      await api.saveSettings({ expiry: settings });
      if (patch.mode) await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save');
      void load();
    }
  }
  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setError(null);
    try {
      setNote(await fn());
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work');
    } finally {
      setBusy(false);
    }
  }
  async function setNever(s: Source, never: boolean) {
    setSources((list) => list?.map((x) => (x.id === s.id ? { ...x, neverExpires: never } : x)) ?? null);
    try {
      await api.updateSource(s.id, { neverExpires: never });
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save');
    }
  }

  const s = o?.settings;
  const day = o?.practiceSince ? Math.floor((Date.now() - o.practiceSince) / DAY) + 1 : null;
  const labelled = o ? o.labels.news + o.labels.information + o.labels.unsure : 0;
  const shown = (sources ?? []).filter((x) => x.kind !== 'ai' && !x.savedPages && x.name.toLowerCase().includes(find.trim().toLowerCase()));

  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar__titles" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <button className="iconbtn" aria-label="Back" onClick={() => goBack(navigate)}>
            <IconBack />
          </button>
          <h1>Expiring news</h1>
        </div>
      </header>
      {error && <div className="error">{error}</div>}
      {note && (
        <p className="hint" style={{ margin: '0 16px' }} role="status">
          {note}
        </p>
      )}
      {o && s && (
        <>
          <div className="section">
            <section className="card">
              <div className="segmented" role="group" aria-label="Expiring news">
                {MODES.map(([m, label]) => (
                  <button key={m} aria-pressed={s.mode === m} onClick={() => void save({ mode: m })}>
                    {label}
                  </button>
                ))}
              </div>
              <span className="hint">{MODE_NOTE[s.mode]}</span>
            </section>
          </div>

          {s.mode === 'practice' && (
            <div className="section">
              <span className="label">
                {day === null ? 'Practice run, starts tonight' : day > EXPIRY_PRACTICE_DAYS ? 'Practice run, two weeks done' : `Practice run, day ${day} of ${EXPIRY_PRACTICE_DAYS}`}
              </span>
              <section className="card">
                <div className="exnums">
                  <div>
                    <strong>{o.practice.gone}</strong>
                    <span>would have left the inbox</span>
                  </div>
                  <div>
                    <strong className="exnums__miss">{o.practice.wanted}</strong>
                    <span>of those you wanted after all, so they’d have been misses</span>
                  </div>
                </div>
                {o.practice.wanted > 0 && (
                  <Link to="/expired?what=misses" className="btn" style={{ width: '100%' }}>
                    Look at the {o.practice.wanted === 1 ? 'miss' : `${o.practice.wanted} misses`}
                  </Link>
                )}
                <span className="hint">
                  {o.practice.gone === 0
                    ? `News has to wait ${s.days === 7 ? 'a week' : s.days === 14 ? 'two weeks' : 'three days'} first, so the first numbers come after that.`
                    : 'More than a handful of misses means the rules need tightening before you switch it on.'}
                </span>
              </section>
            </div>
          )}

          {s.mode === 'on' && (
            <div className="section">
              <span className="label">Last 7 days</span>
              <section className="card">
                <div className="exnums">
                  <div>
                    <strong>{o.week.expired}</strong>
                    <span>expired</span>
                  </div>
                  <div>
                    <strong className="exnums__miss">{o.week.back}</strong>
                    <span>you put back</span>
                  </div>
                </div>
                <Link to="/expired" className="btn" style={{ width: '100%' }}>
                  See what expired
                </Link>
                {o.practice.stillUnread > 0 && (
                  <>
                    <span className="hint">
                      {o.practice.stillUnread} article{o.practice.stillUnread === 1 ? '' : 's'} from the practice run {o.practice.stillUnread === 1 ? 'is' : 'are'} still
                      unread in the inbox. They stay unless you let them go. Anything saved, starred or likely to be read is left out.
                    </span>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const r = await api.expiryLetGo();
                          return `${r.expired} moved to Expired.`;
                        })
                      }
                    >
                      Let them go too
                    </button>
                  </>
                )}
              </section>
            </div>
          )}

          {s.mode !== 'off' && (
            <div className="section">
              <span className="label">
                Unread news leaves after
                <Help topic="expiryDays" />
              </span>
              <section className="card">
                <div className="segmented" role="group" aria-label="Unread news leaves after">
                  {DAYS.map(([d, label]) => (
                    <button key={d} aria-pressed={s.days === d} onClick={() => void save({ days: d })}>
                      {label}
                    </button>
                  ))}
                </div>
                <label className="switchrow">
                  <span style={{ fontSize: 15 }}>One line in the inbox on the last day</span>
                  <input type="checkbox" checked={s.headsUp} onChange={(e) => void save({ headsUp: e.target.checked })} />
                </label>
                <span className="hint">It says how many go tonight and shows the few closest to what you read.</span>
              </section>
            </div>
          )}

          <div className="section">
            <span className="label">These never leave by themselves</span>
            <section className="card">
              <ul className="exstays">
                {STAYS.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </section>
          </div>

          <div className="section">
            <span className="label">Source by source</span>
            <section className="card">
              <div className="inline" style={{ justifyContent: 'space-between' }}>
                <span style={{ fontSize: 14 }}>
                  {o.neverSources.length === 0
                    ? 'Every source is decided per article.'
                    : `${o.neverSources.length} never expire${o.neverSources.length === 1 ? 's' : ''}, the rest are decided per article.`}
                </span>
                <button
                  className="btn btn--small"
                  aria-expanded={sources !== null}
                  onClick={() => {
                    if (sources) setSources(null);
                    else
                      api
                        .sources()
                        .then(setSources)
                        .catch(() => setError('Could not load your sources'));
                  }}
                >
                  {sources ? 'Done' : 'Change'}
                </button>
              </div>
              {sources && (
                <>
                  {sources.length > 12 && <input className="input" placeholder="Find a source" aria-label="Find a source" value={find} onChange={(e) => setFind(e.target.value)} />}
                  <span className="hint">Tick a source and nothing from it ever expires.</span>
                  {shown.map((x) => (
                    <label key={x.id} className="switchrow">
                      <span style={{ fontSize: 15 }}>{x.name}</span>
                      <input type="checkbox" checked={x.neverExpires} onChange={(e) => void setNever(x, e.target.checked)} />
                    </label>
                  ))}
                </>
              )}
            </section>
          </div>

          <div className="section">
            <span className="label">
              News or information
              <Help topic="expiryLabel" />
            </span>
            <section className="card">
              <span style={{ fontSize: 14 }}>
                {labelled === 0
                  ? 'No labels yet. Your PC gives each article one as it summarises it.'
                  : `Last 7 days: ${o.labels.news} news, ${o.labels.information} information, ${o.labels.unsure} not sure.`}
              </span>
              <span className="hint">Wrong label? Tap the tag at the top of the article. Your corrections are shown to the PC as examples.</span>
              {o.unlabelled > 0 && (
                <>
                  <span className="hint">
                    {o.unlabelled} unread article{o.unlabelled === 1 ? ' was' : 's were'} summarised before labels existed, so {o.unlabelled === 1 ? 'it' : 'they'} never
                    expire{o.unlabelled === 1 ? 's' : ''}. Your PC can go back over them once, which writes their summaries again.
                  </span>
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const r = await api.expiryLabelOld();
                        return `${r.queued} sent to your PC. It works through them alongside new articles.`;
                      })
                    }
                  >
                    Label the {o.unlabelled} older ones
                  </button>
                </>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
