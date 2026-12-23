import type { ExpiredEntry } from '@newsletterapp/shared';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { goBack } from '../back';
import { IconBack } from '../icons';

const dayOf = (at: number) => {
  // News goes in the small hours: that night belongs to the evening before.
  const d = new Date(at - 6 * 3_600_000);
  const t = new Date();
  if (d.toDateString() === t.toDateString()) return 'Tonight';
  t.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return 'Last night';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
};

/** News that left the inbox unread, newest first, with Put back. ?what=misses: the ones you turned out to want. */
export function ExpiredPage({ onChanged }: { onChanged: () => void }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const misses = params.get('what') === 'misses';
  const [entries, setEntries] = useState<ExpiredEntry[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [back, setBack] = useState<Set<string>>(new Set());
  const [offer, setOffer] = useState<{ sourceId: string; name: string; count: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(
    async (offset: number) => {
      setLoading(true);
      setError(null);
      try {
        const r = await api.expiredList(misses ? 'misses' : 'expired', offset);
        setEntries((prev) => (offset ? [...prev, ...r.entries] : r.entries));
        setNext(r.next);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load');
      } finally {
        setLoading(false);
      }
    },
    [misses],
  );
  useEffect(() => {
    void load(0);
  }, [load]);

  async function putBack(e: ExpiredEntry) {
    setNote(null);
    try {
      const r = await api.expiryAction(e.item.id, 'back');
      setBack((prev) => new Set(prev).add(e.item.id));
      if (r.offer) setOffer(r.offer);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not put it back');
    }
  }
  async function never(o: { sourceId: string; name: string }) {
    try {
      await api.updateSource(o.sourceId, { neverExpires: true });
      setOffer(null);
      setNote(`${o.name} never expires now. You can change that on its source page.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change it');
    }
  }

  let day = '';
  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar__titles" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <button className="iconbtn" aria-label="Back" onClick={() => goBack(navigate)}>
            <IconBack />
          </button>
          <h1>{misses ? 'Misses' : 'Expired'}</h1>
        </div>
      </header>
      <p className="hint" style={{ margin: '0 16px' }}>
        {misses
          ? 'News that expired, or would have in the practice run, and that you then opened, saved, starred, kept or put back. If there are more than a handful, the rules need tightening.'
          : 'News that left the inbox without being read. It is all still in search, stories and tags, and nothing is deleted.'}
      </p>
      {error && <div className="error">{error}</div>}
      {offer && (
        <div className="notice notice--teal-tint" role="status">
          <div className="notice__text">
            <span className="notice__title">
              That’s {offer.count} {offer.name} articles you’ve put back
            </span>
            <span className="notice__sub">Stop expiring that source?</span>
          </div>
          <div className="inline" style={{ flex: 'none' }}>
            <button className="btn btn--ghost btn--small" onClick={() => setOffer(null)}>
              Not now
            </button>
            <button className="btn btn--primary btn--small" onClick={() => void never(offer)}>
              Never expire it
            </button>
          </div>
        </div>
      )}
      {note && (
        <p className="hint" style={{ margin: '8px 16px' }} role="status">
          {note}
        </p>
      )}
      <div className="exlist">
        {entries.map((e) => {
          const d = dayOf(e.goneAt);
          const head = d !== day;
          day = d;
          const isBack = back.has(e.item.id) || e.item.status === 'inbox';
          return (
            <Fragment key={e.item.id}>
              {head && <h2 className="exlist__day">{d}</h2>}
              <div className="exlist__row">
                <Link to={`/item/${e.item.id}`} className="exlist__main">
                  <span className="exlist__source">
                    {e.item.sourceName ?? e.item.fromName}
                    {!misses && e.wanted ? ' · opened since' : ''}
                  </span>
                  <span className="exlist__title">{e.item.subject}</span>
                </Link>
                {!misses && (
                  <button className="btn btn--small" disabled={isBack} onClick={() => void putBack(e)}>
                    {isBack ? 'Back in inbox' : 'Put back'}
                  </button>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>
      {!loading && !entries.length && !error && (
        <div className="empty">
          <h2>{misses ? 'None so far' : 'Nothing has expired'}</h2>
          <p>
            {misses ? 'No article that expired, or would have, turned out to be one you wanted.' : 'Unread news comes here once it has waited its days.'}{' '}
            <Link to="/settings/expiry">Expiring news settings</Link>
          </p>
        </div>
      )}
      {next !== null && (
        <button className="btn" style={{ margin: '0 16px', width: 'calc(100% - 32px)' }} disabled={loading} onClick={() => void load(next)}>
          {loading ? 'Loading…' : 'Show older'}
        </button>
      )}
    </div>
  );
}
