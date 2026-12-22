import {
  DEFAULT_DAILY_CAP,
  type Address,
  type DiscoverResult,
  type DiscoveredFeed,
  type Me,
  type NewSourceResult,
  type SavePageResult,
} from '@newsletterapp/shared';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { goBack } from '../back';
import { api } from '../api';
import { shortTime } from '../format';
import { AddressRow } from '../components/AddressRow';
import { IconBack, IconCopy } from '../icons';
import { DailyCapPicker, ModePicker, PerDayLine, QuickForm, type FollowMode, type FollowPreset } from './AddBuilders';
import { FindForm } from './Follow';

export function AddPage({ me }: { me: Me }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [label, setLabel] = useState('');
  const [created, setCreated] = useState<Address | null>(null);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    api.addresses().then(setAddresses).catch(() => undefined);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!label.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const a = await api.createAddress(label.trim());
      setCreated(a);
      setAddresses((prev) => [a, ...prev]);
      setLabel('');
      await copy(a.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the address');
    } finally {
      setBusy(false);
    }
  }

  async function copy(email: string) {
    try {
      await navigator.clipboard.writeText(email);
      setCopied(email);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard can be unavailable (http, older browsers); the address is still shown.
    }
  }

  return (
    <div className="page">
      <header className="topbar">
        <div className="topbar__titles" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <button className="iconbtn" aria-label="Back" onClick={() => goBack(navigate)}>
            <IconBack />
          </button>
          <h1>Add</h1>
        </div>
      </header>

      <PageSection />
      <div className="section">
        <span className="label">Find a way to follow</span>
        <FindForm />
        <Link to="/settings/sources/follow" className="hint">
          Past lookups
        </Link>
      </div>
      {/* "Follow the site instead" swaps in ?url=, which starts the lookup afresh. */}
      <FollowSection key={params.get('url') ?? ''} />
      <OpmlSection />

      <div className="section">
        <span className="label">A newsletter</span>
        <form className="card" onSubmit={submit}>
          <p className="hint" style={{ margin: 0 }}>
            Use a new address for each newsletter, so you always know who sent what, and who shared your address.
          </p>
          <div className="field">
            <label htmlFor="nl-name">Newsletter name</label>
            <input
              id="nl-name"
              className="input"
              placeholder="e.g. Money Matters"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              autoComplete="off"
            />
          </div>
          {me.domain ? null : (
            <p className="hint" style={{ margin: 0, color: 'var(--amber-ink)' }}>
              MAIL_DOMAIN isn't set yet, so only the first half of the address is shown. Add it as a deploy variable (see README).
            </p>
          )}
          <button className="btn btn--primary" disabled={busy || !label.trim()} type="submit">
            Create address
          </button>
          {error && <div className="error" style={{ margin: 0 }}>{error}</div>}
          {created && (
            <>
              <div className="addressbox">
                <strong>{created.email}</strong>
                <button type="button" className="btn btn--primary btn--small" onClick={() => void copy(created.email)}>
                  <IconCopy size={16} /> {copied === created.email ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="hint" style={{ margin: 0 }}>
                Paste it into the newsletter's sign-up form. The confirmation email will appear in your inbox here, and the first
                sender to this address is allowed automatically.
              </p>
            </>
          )}
        </form>
      </div>

      {addresses.length > 0 && (
        <div className="section">
          <span className="label">Your addresses</span>
          <div className="card card--list">
            {addresses.map((a) => (
              <AddressRow
                key={a.id}
                address={a}
                onCopy={(email) => void copy(email)}
                onChange={(u) => setAddresses((prev) => prev.map((x) => (x.id === u.id ? u : x)))}
                onDeleted={(id) => setAddresses((prev) => prev.filter((x) => x.id !== id))}
                onError={setError}
              />
            ))}
          </div>
          <p className="hint">
            Tap an address for its emails by month, a name and note, and Block. Block one if it starts getting spam or was passed on;
            everything sent to it is then dropped. One that never received anything can be deleted.
          </p>
          {error && <div className="error">{error}</div>}
        </div>
      )}
    </div>
  );
}

/** The first web address in a shared link, which may be a whole sentence ("Look at this https://…"). */
function firstUrl(s: string): string {
  return s.match(/https?:\/\/\S+/)?.[0] ?? s.trim();
}

/**
 * One page on its own: it goes into the inbox once, and its site isn't followed.
 * The phone's share sheet opens /add?shared_url=… (or shared_text=…), which fills this in.
 */
function PageSection() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const shared = params.get('shared_url') || params.get('shared_text') || '';
  const [url, setUrl] = useState(firstUrl(shared));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<SavePageResult | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // A file shared from the phone that could not be kept comes back here with the reason.
  const shareError = params.get('share_error');
  // The "Save to Reader" bookmark opens /add?save=1&shared_url=… in a small window: save straight away, then close.
  const autoSave = params.get('save') === '1' && Boolean(shared);
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoSave || autoStarted.current) return;
    autoStarted.current = true;
    void add();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSave]);
  useEffect(() => {
    // Only a window the bookmark opened can close itself; a normal tab just stays on the result.
    if (!autoSave || !done || !window.opener) return;
    const t = window.setTimeout(() => window.close(), 2500);
    return () => window.clearTimeout(t);
  }, [autoSave, done]);

  async function upload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setError(null);
    setDone(null);
    try {
      setDone(await api.uploadFile(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload that file');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function add(e?: FormEvent) {
    e?.preventDefault();
    const target = firstUrl(url);
    if (!target) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      setDone(await api.savePage(target));
      setUrl('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add that page');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="section">
      <span className="label">Just one page</span>
      {autoSave && (
        // The bookmark's small window: the outcome first, where it can be seen.
        <div className={error ? 'error' : 'card'} style={{ marginBottom: 12 }} role="status">
          {error
            ? `Couldn't save: ${error}`
            : done
              ? `${done.already ? '✓ Already in the app' : '✓ Saved'}: ${done.title}`
              : 'Saving this page…'}
        </div>
      )}
      <form className="card" onSubmit={(e) => void add(e)}>
        <div className="field">
          <label htmlFor="page-url">Page address</label>
          <input
            id="page-url"
            className="input"
            type="url"
            inputMode="url"
            placeholder="https://…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoComplete="off"
            autoFocus={Boolean(shared)}
          />
        </div>
        <p className="hint" style={{ margin: 0 }}>
          Adds this one page to your inbox as a clean copy, without following the site. It's kept under Saved pages.
        </p>
        <div className="inline">
          <button className="btn btn--primary" disabled={busy || !url.trim()} type="submit">
            {busy ? 'Adding…' : 'Add to inbox'}
          </button>
          {shared && !done && (
            <button
              type="button"
              className="btn"
              onClick={() => navigate(`/add?url=${encodeURIComponent(firstUrl(shared))}`, { replace: true })}
            >
              Follow the site instead
            </button>
          )}
          {shared && !done && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() =>
                void api
                  .followStart(shared, firstUrl(shared).startsWith('http') ? firstUrl(shared) : null)
                  .then((l) => navigate(`/follow/${l.id}`))
                  .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not start the lookup'))
              }
            >
              Find ways to follow this
            </button>
          )}
        </div>
        <div className="inline" style={{ flexWrap: 'wrap' }}>
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf,image/*,text/plain,.txt,.md"
            style={{ display: 'none' }}
            onChange={(e) => void upload(e.target.files?.[0])}
          />
          <button type="button" className="btn btn--small" disabled={uploading} onClick={() => fileInput.current?.click()}>
            {uploading ? 'Uploading…' : 'Upload a file'}
          </button>
          <span className="hint" style={{ margin: 0 }}>
            A PDF from this device (up to 25 MB): your PC reads its text, pictures, charts and tables.
          </span>
        </div>
        {(error ?? shareError) && <div className="error" style={{ margin: 0 }}>{error ?? shareError}</div>}
        {done && (
          <div className="inline" style={{ flexWrap: 'wrap' }}>
            <span className="hint" style={{ margin: 0 }}>
              {done.already ? 'Already in the app: ' : 'Added: '}
              <strong>{done.title}</strong>
              {done.waitingForPc
                ? done.helperOnline
                  ? '. Your PC is making a readable copy now.'
                  : '. Your PC makes a readable copy when it is back on.'
                : '.'}
            </span>
            <Link to={`/item/${done.itemId}`} className="btn btn--small">
              Open it
            </Link>
          </div>
        )}
      </form>
    </div>
  );
}

/**
 * Paste a site, blog or feed address: the app finds the feed, or offers to
 * watch the page for new articles when there isn't one. Opening /add?url=...
 * fills it in and looks straight away (for sharing a link into the app).
 */
function FollowSection() {
  const [params] = useSearchParams();
  const [url, setUrl] = useState(params.get('url') ?? params.get('text') ?? '');
  const [found, setFound] = useState<DiscoverResult | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<NewSourceResult | null>(null);
  const [mode, setMode] = useState<FollowMode>('site');
  const [preset, setPreset] = useState<FollowPreset | null>(null);
  const started = useRef(false);

  async function look(e?: FormEvent, quick?: FollowPreset) {
    e?.preventDefault();
    const target = quick?.url ?? url.trim();
    if (!target) return;
    setPreset(quick ?? null);
    setLooking(true);
    setError(null);
    setFound(null);
    setDone(null);
    try {
      setFound(await api.discoverSource(target));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not look up that address');
    } finally {
      setLooking(false);
    }
  }

  useEffect(() => {
    // A shared link may be a whole sentence; take the first web address in it.
    const shared = url.match(/https?:\/\/\S+/)?.[0];
    if (shared && shared !== url) setUrl(shared);
    if (!started.current && (params.get('url') || params.get('text'))) {
      started.current = true;
      void look();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="section">
      <span className="label">A website, blog or feed</span>
      <ModePicker
        mode={mode}
        onChange={(m) => {
          setMode(m);
          setFound(null);
          setDone(null);
          setError(null);
        }}
      />
      {mode !== 'site' && <QuickForm mode={mode} onLook={(p) => void look(undefined, p)} />}
      {mode !== 'site' && looking && <span className="hint">Looking…</span>}
      {mode !== 'site' && error && <div className="error">{error}</div>}
      {mode === 'site' && (
      <form className="card" onSubmit={(e) => void look(e)}>
        <div className="field">
          <label htmlFor="follow-url">Address</label>
          <input
            id="follow-url"
            className="input"
            type="url"
            inputMode="url"
            placeholder="e.g. example.com/blog"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoComplete="off"
          />
        </div>
        <button className="btn btn--primary" disabled={looking || !url.trim()} type="submit">
          {looking ? 'Looking…' : 'Find feed'}
        </button>
        <span className="hint" style={{ margin: 0 }}>
          Paste a site or a feed. If the site has no feed, the app can watch the page for new articles instead.
        </span>
        {error && <div className="error" style={{ margin: 0 }}>{error}</div>}
      </form>
      )}

      {done && (
        <div className="notice notice--teal">
          <div className="notice__text">
            <span className="notice__title">Following {done.source.name}</span>
            <span className="notice__sub">
              {done.waitingForPc
                ? 'Your PC fetches it next time the helper checks in (within a minute or two when the PC is on).'
                : done.added > 0
                  ? `${done.added} latest post${done.added === 1 ? '' : 's'} added to your inbox.`
                  : 'Nothing new yet; it is checked every hour.'}
            </span>
            <span className="inline">
              <Link to={`/?source=${done.source.id}`} className="btn btn--small">
                Show posts
              </Link>
              <Link to={`/source/${done.source.id}`} className="btn btn--ghost btn--small">
                Settings for it
              </Link>
            </span>
          </div>
        </div>
      )}

      {found && !done && (
        <>
          {found.existingSourceId && (
            <div className="notice notice--amber">
              <div className="notice__text">
                <span className="notice__title">You already follow this</span>
                <Link to={`/source/${found.existingSourceId}`} className="notice__sub">
                  Open its settings
                </Link>
              </div>
            </div>
          )}
          {found.feeds.map((f) => (
            <FeedOption key={f.feedUrl} feed={f} siteUrl={found.url} preset={preset} onDone={setDone} />
          ))}
          {preset && found.feeds.length === 0 && preset.feedUrl && (
            // Reddit in particular turns Cloudflare away; the PC can still read the feed.
            <FeedOption
              feed={{ feedUrl: preset.feedUrl, title: preset.name, siteUrl: null, format: 'rss', sample: [], teasers: false, perDay: null }}
              siteUrl={preset.feedUrl}
              preset={preset}
              viaPc
              onDone={setDone}
            />
          )}
          {!preset && found.page && <PageOption found={found} onDone={setDone} />}
          {found.feeds.length === 0 && (!found.page || preset) && !preset?.feedUrl && (
            <div className="error">
              {preset ? "Couldn't find that. Check the spelling, or paste the full link from the browser." : (found.error ?? 'Nothing to follow at that address')}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const START_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: 'Nothing old, only new posts' },
  { value: 1, label: 'The latest post' },
  { value: 3, label: 'The latest 3 posts' },
  { value: 5, label: 'The latest 5 posts' },
  { value: 10, label: 'The latest 10 posts' },
  { value: 20, label: 'The latest 20 posts' },
];

/** How many of a new source's latest posts to bring in straight away. */
export function StartWithPicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <label className="inline" style={{ flexWrap: 'wrap', gap: 8 }}>
      <span className="hint" style={{ margin: 0 }}>To start, bring in</span>
      <select className="input" style={{ flex: '1 1 160px' }} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {START_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function SourceFields({
  name,
  setName,
  category,
  setCategory,
}: {
  name: string;
  setName: (v: string) => void;
  category: string;
  setCategory: (v: string) => void;
}) {
  const [categories, setCategories] = useState<string[]>([]);
  useEffect(() => {
    api
      .settings()
      .then((s) => setCategories(s.categories))
      .catch(() => undefined);
  }, []);
  return (
    <div className="inline" style={{ flexWrap: 'wrap' }}>
      <input className="input" style={{ flex: '2 1 160px' }} aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <select className="input" style={{ flex: '1 1 120px' }} aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
        <option value="">No category</option>
        {categories.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
    </div>
  );
}

function FeedOption({
  feed,
  siteUrl,
  preset,
  viaPc = false,
  onDone,
}: {
  feed: DiscoveredFeed;
  siteUrl: string;
  preset?: FollowPreset | null;
  /** Cloudflare couldn't read the feed, so the PC fetches it. */
  viaPc?: boolean;
  onDone: (r: NewSourceResult) => void;
}) {
  const [name, setName] = useState(preset?.name || feed.title || new URL(feed.feedUrl).hostname);
  const [category, setCategory] = useState('');
  const [startWith, setStartWith] = useState(preset ? 3 : 5);
  const [dailyCap, setDailyCap] = useState(preset?.dailyCap ?? DEFAULT_DAILY_CAP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function follow() {
    setBusy(true);
    setError(null);
    try {
      onDone(
        await api.addSource({
          kind: 'feed',
          url: feed.siteUrl ?? siteUrl,
          feedUrl: feed.feedUrl,
          name,
          category: category || null,
          startWith,
          dailyCap,
          ...(preset ? { postFilter: preset.postFilter } : {}),
          ...(viaPc ? { fetchVia: 'pc' as const } : {}),
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not follow it');
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <span className="label">{feed.format === 'json' ? 'JSON feed' : feed.format === 'atom' ? 'Atom feed' : 'RSS feed'}</span>
      <span className="hint" style={{ margin: 0, wordBreak: 'break-all' }}>
        {feed.feedUrl}
      </span>
      {feed.sample.length > 0 && (
        <ul className="hint" style={{ margin: 0, paddingLeft: 18 }}>
          {feed.sample.map((p) => (
            <li key={p.url ?? p.title}>
              {p.title}
              {p.publishedAt ? ` · ${shortTime(p.publishedAt)}` : ''}
            </li>
          ))}
        </ul>
      )}
      {feed.teasers && (
        <span className="hint" style={{ margin: 0 }}>
          This feed only has the start of each post, so your PC fetches the full articles.
        </span>
      )}
      {viaPc && (
        <span className="hint" style={{ margin: 0 }}>
          Cloudflare couldn't read this feed (the site turns it away), so your PC will fetch it instead.
        </span>
      )}
      {preset && <span className="hint" style={{ margin: 0 }}>{preset.note}</span>}
      <PerDayLine perDay={feed.perDay} cap={dailyCap} />
      <SourceFields name={name} setName={setName} category={category} setCategory={setCategory} />
      <StartWithPicker value={startWith} onChange={setStartWith} />
      <DailyCapPicker value={dailyCap} onChange={setDailyCap} />
      <button className="btn btn--primary" disabled={busy} onClick={() => void follow()}>
        Follow
      </button>
      {error && <div className="error" style={{ margin: 0 }}>{error}</div>}
    </section>
  );
}

function PageOption({ found, onDone }: { found: DiscoverResult; onDone: (r: NewSourceResult) => void }) {
  const page = found.page!;
  const [name, setName] = useState(page.title ?? new URL(page.url).hostname.replace(/^www\./, ''));
  const [category, setCategory] = useState('');
  const [hint, setHint] = useState('');
  const [render, setRender] = useState(page.scripted);
  const [startWith, setStartWith] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function watch() {
    setBusy(true);
    setError(null);
    try {
      onDone(await api.addSource({ kind: 'site', url: page.url, name, category: category || null, render, linkHint: hint.trim() || null, startWith }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not watch it');
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <span className="label">{found.feeds.length > 0 ? 'Or watch the page itself' : 'No feed found: watch the page'}</span>
      {page.blocked ? (
        <span className="hint" style={{ margin: 0 }}>
          {found.error ?? 'Cloudflare could not open this page.'} Your PC can try instead.
        </span>
      ) : page.sample.length > 0 ? (
        <>
          <span className="hint" style={{ margin: 0 }}>
            Articles found on the page:
          </span>
          <ul className="hint" style={{ margin: 0, paddingLeft: 18 }}>
            {page.sample.map((l) => (
              <li key={l.url}>{l.title}</li>
            ))}
          </ul>
        </>
      ) : (
        <span className="hint" style={{ margin: 0 }}>
          No article links stood out on the page{page.scripted ? '; it looks built by JavaScript, so your PC will open it in a browser' : ''}.
        </span>
      )}
      <span className="hint" style={{ margin: 0 }}>
        Your PC checks the page every few hours and brings in each new article as a clean copy.
      </span>
      <SourceFields name={name} setName={setName} category={category} setCategory={setCategory} />
      <StartWithPicker value={startWith} onChange={setStartWith} />
      <div className="field">
        <label htmlFor="link-hint">Only links containing (optional)</label>
        <input id="link-hint" className="input" placeholder="e.g. /blog/" value={hint} onChange={(e) => setHint(e.target.value)} />
      </div>
      <label className="switchrow">
        <span style={{ fontSize: 15 }}>Needs a browser (page built by JavaScript)</span>
        <input type="checkbox" checked={render} onChange={(e) => setRender(e.target.checked)} />
      </label>
      <button className="btn btn--primary" disabled={busy} onClick={() => void watch()}>
        Watch this page
      </button>
      {error && <div className="error" style={{ margin: 0 }}>{error}</div>}
    </section>
  );
}

/** Feedly (or any reader) export: Organize → OPML. Folders become folders, and categories when the names match. */
function OpmlSection() {
  const [busy, setBusy] = useState(false);
  const [startWith, setStartWith] = useState(5);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await api.importOpml(await file.text(), startWith);
      setResult(
        `${r.added} feed${r.added === 1 ? '' : 's'} added${r.skipped ? `, ${r.skipped} you already follow` : ''}. ` +
          (r.added > 0 ? (startWith > 0 ? 'Their latest posts arrive over the next hour or so.' : 'New posts arrive from now on.') : ''),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="section">
      <span className="label">Import from Feedly</span>
      <section className="card">
        <span className="hint" style={{ margin: 0 }}>
          In Feedly, open Organize Sources and export OPML, then pick the file here. Each feed brings in the latest posts you choose
          below, then new ones as they appear.
        </span>
        <StartWithPicker value={startWith} onChange={setStartWith} />
        <label className="btn" style={{ textAlign: 'center' }}>
          {busy ? 'Importing…' : 'Choose OPML file'}
          <input type="file" accept=".opml,.xml,text/xml,text/x-opml,application/xml" hidden disabled={busy} onChange={(e) => void onFile(e)} />
        </label>
        {result && <span className="hint" style={{ margin: 0 }}>{result}</span>}
        {error && <div className="error" style={{ margin: 0 }}>{error}</div>}
      </section>
    </div>
  );
}

