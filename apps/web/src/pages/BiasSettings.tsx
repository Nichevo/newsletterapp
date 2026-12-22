import type { BiasSettings } from '@newsletterapp/shared';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { goBack } from '../back';
import { api } from '../api';
import { refreshBias } from '../bias';
import { BiasLegend } from '../components/Bias';
import { IconBack } from '../icons';

/** Settings > PC helper and AI > Lean and establishment. */
export function BiasSettingsPage() {
  const navigate = useNavigate();
  const [s, setS] = useState<BiasSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .biasSettings()
      .then(setS)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load'));
  }, []);

  async function change(patch: Partial<BiasSettings>) {
    if (!s) return;
    setS({ ...s, ...patch });
    try {
      setS(await api.saveBiasSettings(patch));
      refreshBias();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save');
    }
  }

  const row = (key: keyof BiasSettings, title: string, sub: string, disabled = false) => (
    <label className="switchrow" style={{ opacity: disabled ? 0.5 : 1 }}>
      <span>
        <strong>{title}</strong>
        <span className="cardrow__sub" style={{ display: 'block' }}>
          {sub}
        </span>
      </span>
      <input type="checkbox" checked={Boolean(s?.[key])} disabled={disabled} onChange={(e) => void change({ [key]: e.target.checked })} />
    </label>
  );

  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar__titles" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <button className="iconbtn" aria-label="Back" onClick={() => goBack(navigate)}>
            <IconBack />
          </button>
          <h1>Lean and establishment</h1>
        </div>
      </header>
      {error && <div className="error">{error}</div>}
      {s && (
        <>
          <div className="section">
            <section className="card">
              {row('enabled', 'Rate sources', 'Your PC rates each source that covers politics or society on two scales, from its last 20 posts, and again every 3 months.')}
              {row('articleHints', 'Article hints', 'Articles about politics or society get their own rating with their summary (no extra PC time), so the reader can say when one tilts further than its source.', !s.enabled)}
              {row('inboxDots', 'Dots on inbox rows', 'Two small dots beside the source name: lean, then establishment.', !s.enabled)}
            </section>
          </div>
          <div className="section">
            <span className="label">How it works</span>
            <section className="card">
              <p className="hint">
                The same way verity.news does it: a model reads each outlet's recent headlines and summaries and scores it 1 to 5 for lean (1 left, 5 right, on
                the US scale for every outlet, New Zealand ones included) and for establishment (1 anti-establishment: usually challenges governments, big business
                and mainstream institutions; 5 pro-establishment: usually relays what they say). Sources with no politics in them (comics, release notes, how-tos)
                are Not political and stay out of all the figures.
              </p>
              <p className="hint">
                Your own say always wins: change a rating, or call a source Not political, on its source page. The ratings are a guide, not a verdict, so look at
                them alongside the reasons the PC gives.
              </p>
              <BiasLegend />
            </section>
          </div>
          <div className="section">
            <Link to="/stats/balance" className="btn btn--ghost btn--small">
              See Statistics &gt; Balance
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
