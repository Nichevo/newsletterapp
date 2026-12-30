import { ReaderBias } from '../components/Bias';
import type { AskPreset, CatchUpThemeRef, FetchPageStatus, Highlight, ItemBody, ItemHighlights, ItemSummary, UnsubscribeResult } from '@newsletterapp/shared';
import { fileFilterOf, fileTag } from '@newsletterapp/shared';
import { noteDeleted } from '../deleted';
import { TagChip } from '../components/TagChip';
import { ExpiryTag, type ExpiryDone } from '../components/Expiry';
import { openedFrom } from '../openedFrom';
import { BringBackLine, BringBackSheet, savedToastText } from '../components/BringBack';
import { TagEditor } from '../components/TagEditor';
import { NearLinks, StoryBanner } from '../components/StoryBanner';
import { useKeySentences } from '../components/KeySentences';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { goBack } from '../back';
import { api, isPhone } from '../api';
import { EmailBody } from '../components/EmailBody';
import { tailStart } from '../adTail';
import { PictureViewer, RowPicture } from '../components/ItemRow';
import { AiNotes, HighlightSheet, SelectionBar, TextBody, useArticleSelection } from '../components/Highlights';
import { applyMarks, matchScore, revealMark } from '../highlight';
import { aiAttribution, longDate, readingMinutes, shortTime } from '../format';
import { IconArchive, IconBack, IconBookmark, IconCheck, IconChevron, IconExternal, IconImage, IconSettings, IconStar, IconThumbDown, IconThumbUp } from '../icons';
import { getHideSponsored, liveLink, getNotesPlace, getTextSize, imagesAllowed, setImagesAllowed, textSizePx, type AskOutputPref } from '../prefs';
import { outlineOf } from '../quick';
import { neighbours } from '../readingList';

const KIND_NAME: Record<ItemSummary['kind'], string> = { newsletter: 'Newsletter', feed: 'Feed', site: 'Website', ai: 'AI note' };
const PLATFORM_NAME = { reddit: 'Reddit', youtube: 'YouTube', github: 'GitHub' } as const;

export function ReaderPage({ onChanged, keySentencesOn = false }: { onChanged: () => void; keySentencesOn?: boolean }) {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [item, setItem] = useState<ItemSummary | null>(null);
  // Answers can arrive after you've moved on to the next article: they only change the one they're about.
  const openId = useRef(id);
  openId.current = id;
  const updateItem = useCallback((next: ItemSummary) => setItem((cur) => (cur?.id === next.id ? next : cur)), []);
  const patchItem = (itemId: string, patch: Partial<ItemSummary>) => setItem((cur) => (cur?.id === itemId ? { ...cur, ...patch } : cur));
  // The morning catch-up theme it was last grouped under (kept apart from tags).
  const [theme, setTheme] = useState<{ itemId: string; ref: CatchUpThemeRef } | null>(null);
  useEffect(() => {
    let alive = true;
    api
      .itemCatchUpTheme(id)
      .then((r) => alive && setTheme(r.theme ? { itemId: id, ref: r.theme } : null))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id]);
  const [body, setBody] = useState<ItemBody | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped by "Try again" when the article couldn't load.
  const [attempt, setAttempt] = useState(0);
  const [loadImages, setLoadImages] = useState(false);
  const [sponsoredCount, setSponsoredCount] = useState(0);
  const [showSponsored, setShowSponsored] = useState(false);
  const [adTailFound, setAdTailFound] = useState(false);
  const [showAdTail, setShowAdTail] = useState(false);
  const [editTags, setEditTags] = useState(false);
  const fontSize = textSizePx(getTextSize());
  const nav = useMemo(() => neighbours(id), [id]);
  const [params] = useSearchParams();
  const marks = useHighlights(id, params.get('hl'));
  const keys = useKeySentences({ item, root: marks.articleRoot, enabled: keySentencesOn, onKept: marks.added });

  // Previous / Next replace the current entry so Back still returns to the inbox.
  const go = useCallback(
    (target: string | null) => {
      if (target) navigate(`/item/${target}`, { replace: true });
    },
    [navigate],
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (marks.capture) return; // the highlight bar has its own keys while text is selected
      if (e.key === 'ArrowLeft' || e.key === 'k') go(nav.prev);
      if (e.key === 'ArrowRight' || e.key === 'j') go(nav.next);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav, go, marks.capture]);
  const hideSponsored = getHideSponsored() && !showSponsored;

  useEffect(() => {
    let cancelled = false;
    setItem(null);
    setEditTags(false);
    setBody(null);
    setError(null);
    setLoadImages(false);
    setSponsoredCount(0);
    setShowSponsored(false);
    setAdTailFound(false);
    setShowAdTail(false);
    Promise.all([api.item(id), api.itemBody(id)])
      .then(async ([i, b]) => {
        // A copy fetched again since: ask for that version (rare, so the first request stays parallel).
        if (i.bodyVersion > 0) b = await api.itemBody(id, i.bodyVersion);
        if (cancelled) return;
        // Opening it marks it read on the server (the 'open' event), so show it read here
        // too, or the button keeps offering "Mark read".
        setItem(i.readAt ? i : { ...i, readAt: Date.now(), readVia: 'reader', readDevice: isPhone() });
        setBody(b);
        // Images in feed posts and web articles can't tell anyone you opened an email, so they just load.
        setLoadImages(i.kind !== 'newsletter' || imagesAllowed(i.sourceId));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load');
      });
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  useReadingTracker(id, item !== null);

  // A picture tapped in the article, shown over the reader with a Close button.
  const [picture, setPicture] = useState<string | null>(null);
  const closePicture = useCallback(() => setPicture(null), []);
  useEffect(() => setPicture(null), [id]);

  const onLinkClick = useCallback(
    (href: string) => {
      api.event(id, { type: 'link_click', device: isPhone(), url: href });
    },
    [id],
  );

  // The note after Save or Star ("Saved · back in 2 weeks"), and its Change sheet.
  const [bbToast, setBbToast] = useState<string | null>(null);
  const [bbSheet, setBbSheet] = useState(false);
  const bbTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(bbTimer.current), []);
  async function pickBringBack(dueAt: number | null) {
    setBbSheet(false);
    if (!item) return;
    try {
      const r = await api.setBringBack(item.id, dueAt);
      patchItem(item.id, { bringBack: r.bringBack });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the date');
    }
  }

  async function act(
    action: 'save' | 'unsave' | 'interesting' | 'uninteresting' | 'archive' | 'unarchive' | 'read' | 'unread' | 'not_interested' | 'interested',
  ) {
    if (!item) return;
    try {
      const updated = await api.itemAction(item.id, action);
      updateItem(updated);
      onChanged();
      if (openId.current !== updated.id) return;
      if (action === 'archive') goBack(navigate);
      // Bring back later: say when it comes back, with Change.
      if (action === 'save' || action === 'interesting') {
        window.clearTimeout(bbTimer.current);
        setBbToast(savedToastText(action === 'save' ? 'Saved' : 'Starred', updated.bringBack));
        bbTimer.current = window.setTimeout(() => setBbToast(null), 6000);
      }
    } catch (err) {
      if (openId.current === item.id) setError(err instanceof Error ? err.message : 'Action failed');
    }
  }

  /** After a choice on the Expires tag. Nothing moves you off the page: the tag itself says what happened. */
  function expiryDone(d: ExpiryDone) {
    updateItem(d.item);
    onChanged();
  }

  /** Your say on adverts; the item may move in or out of the Inbox with it. */
  async function setAdvert(advert: boolean) {
    if (!item) return;
    try {
      await api.setAdvert(item.id, advert);
      updateItem(await api.item(item.id));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  }

  async function adTailWrong() {
    if (!item?.ads) return;
    try {
      await api.setAdTailWrong(item.id, true);
      patchItem(item.id, { ads: { ...item.ads, tailWrong: true } });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  }

  // An ad tacked onto the end (the AI's guess): hidden from its first words down, unless you said it wasn't one.
  const adTail = item?.ads && !item.ads.tailWrong ? item.ads.tail : null;
  const textTailAt = adTail && !body?.html && body?.text ? tailStart(body.text, adTail) : null;
  const tailHidden = body?.html ? adTailFound : textTailAt !== null;

  const hasRemoteImages = body?.html ? /<img[^>]+src=["']?https?:/i.test(body.html) : false;
  // The post's inbox picture, when the saved article lost it (some sites' pictures sit
  // outside the text the app keeps, or load only by script).
  const missingPicture =
    item?.leadImage && body && loadImages && !(body.html && /<img\b[^>]*\ssrc=["']?(https?:|\/api\/)/i.test(body.html)) ? item.leadImage : null;

  function allowImagesForSource() {
    if (item?.sourceId) setImagesAllowed(item.sourceId, true);
    setLoadImages(true);
  }

  return (
    <div className="reader">
      <div className="reader__bar">
        <button className="iconbtn" aria-label="Back" onClick={() => goBack(navigate)}>
          <IconBack />
        </button>
        <div className="reader__who">
          {item?.sourceId ? (
            // Tap the name to open the source's settings (AI, pictures, category, pause...).
            <Link to={`/source/${item.sourceId}`} className="reader__source" title="Source settings">
              <strong>{item.sourceName ?? item.fromName ?? item.fromEmail ?? ''}</strong>
              <IconSettings size={13} />
            </Link>
          ) : (
            <strong>{item?.sourceName ?? item?.fromName ?? item?.fromEmail ?? ''}</strong>
          )}
          <span>
            {item ? `${item.platform ? PLATFORM_NAME[item.platform] : KIND_NAME[item.kind]} · ${readingMinutes(item.wordCount ?? body?.text)} min read` : ''}
          </span>
          {item?.summaryIsAll && (
            <span className="chip chip--outline chip--sumall" style={{ alignSelf: 'flex-start', fontSize: 11, padding: '1px 8px' }} title="The article is barely longer than its AI summary, so opening it adds little. Reading the summary counts as reading it in full.">
              Summary is all
            </span>
          )}
        </div>
        {nav.position !== null && (
          <div className="reader__nav">
            <button className="iconbtn" aria-label="Previous in list" disabled={!nav.prev} onClick={() => go(nav.prev)}>
              <IconChevron style={{ transform: 'rotate(90deg)' }} />
            </button>
            <span className="reader__nav-pos">
              {nav.position}/{nav.total}
            </span>
            <button className="iconbtn" aria-label="Next in list" disabled={!nav.next} onClick={() => go(nav.next)}>
              <IconChevron style={{ transform: 'rotate(-90deg)' }} />
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="error">
          {error}
          {!item && (
            <>
              {' '}
              <button className="linkbtn" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            </>
          )}
        </div>
      )}

      {item && (
        <div className="reader__head">
          {item.expiry && (item.expiry.kind === 'news' || item.expiry.outcome === 'expired') && <ExpiryTag item={item} onDone={expiryDone} />}
          <h1>{item.subject}</h1>
          {item.kind !== 'ai' && <ReaderBias itemId={item.id} sourceId={item.sourceId} sourceName={item.sourceName ?? item.fromName ?? 'its source'} />}
          {(item.savedAt || item.interestingAt || item.bringBack) && (
            <BringBackLine item={item} showEmpty onChange={(bringBack) => patchItem(item.id, { bringBack })} />
          )}
          <div className="reader__chips">
            <span className="chip chip--outline">{longDate(item.receivedAt)}</span>
            {item.readAt && <span className="chip chip--outline">{readLabel(item)}</span>}
            {item.kind !== 'ai' && (
              <button
                type="button"
                className={`chip ${item.notInterestedAt ? 'chip--warn' : 'chip--outline'} chip--button`}
                aria-pressed={Boolean(item.notInterestedAt)}
                title="A clear no for this one: counts against its source when you look at which sources add value"
                onClick={() => void act(item.notInterestedAt ? 'interested' : 'not_interested')}
              >
                {item.notInterestedAt ? 'Not interested ✕' : 'Not interested?'}
              </button>
            )}
            {item.kind !== 'ai' && !item.advert && (
              <button
                type="button"
                className="chip chip--outline chip--button"
                title="The whole thing is just an advert: moves it to Adverts"
                onClick={() => void setAdvert(true)}
              >
                Advert?
              </button>
            )}
            {item.expiry && item.expiry.kind !== 'news' && item.expiry.outcome !== 'expired' && <ExpiryTag item={item} onDone={expiryDone} />}
            {item.toAddress && <span className="chip chip--outline">to {item.toAddress}</span>}
            {item.file && (
              <Link className="chip chip--file" to={`/?kind=${fileFilterOf(item.file.type)}`} title="Show all of this type">
                {fileTag(item.file)}
              </Link>
            )}
            {item.savedAt && <span className="chip chip--warn">Saved</span>}
            {item.interestingAt && <span className="chip chip--warn">★ Interesting</span>}
            {item.category && <span className="chip chip--category">{item.category}</span>}
            {item.sponsored && <span className="chip chip--outline">Has a sponsored section</span>}
            {item.tags.map((t) => (
              <TagChip key={t} tag={t} count={item.tagCounts?.[t]} mine={item.myTags?.includes(t)} />
            ))}
            {theme && theme.itemId === item.id && (
              <Link className="chip chip--theme" to={`/review/day/${theme.ref.catchUpId}/${theme.ref.themeId}`} title="The morning catch-up theme it was grouped under">
                Catch-up theme: {theme.ref.name}
              </Link>
            )}
            {item.kind !== 'ai' && (
              <button
                type="button"
                className="chip chip--outline chip--button chip--addtag"
                aria-expanded={editTags}
                title="Add your own tag, or take off a wrong one"
                onClick={() => setEditTags((v) => !v)}
              >
                {item.tags.length ? '+ Tag' : '+ Add a tag'}
              </button>
            )}
          </div>
          {editTags && item.kind !== 'ai' && (
            <TagEditor item={item} onChange={(r) => patchItem(item.id, r)} onClose={() => setEditTags(false)} />
          )}
          {marks.place === 'bottom' && marks.noteCount > 0 && (
            <button className="chip chip--ai notes-jump" onClick={marks.scrollToNotes}>
              {marks.noteCount} AI note{marks.noteCount === 1 ? '' : 's'} ↓
            </button>
          )}
          {item.advert && (
            <div className="advert-banner" role="status">
              <span>
                <span className="chip chip--advert">Advert</span>{' '}
                {item.ads?.by === 'you' ? 'You marked this as an advert.' : 'The AI marked this as an advert.'}
              </span>
              <button className="btn btn--small" onClick={() => void setAdvert(false)}>
                Not an advert
              </button>
            </div>
          )}
          {item.story && <StoryBanner itemId={item.id} />}
          {item.summary && <AiSummary item={item} onItem={updateItem} marks={marks} />}
          {keys.legend}
          {keys.line}
          {item.kind !== 'ai' && (
            <QuickSummary
              preview={item.preheader ?? item.snippet}
              html={body?.html ?? null}
              folded={Boolean(item.summary)}
              pending={!item.summary && (item.aiStatus === 'pending' || item.aiStatus === 'working')}
              onLinkClick={onLinkClick}
            />
          )}
          {marks.place === 'top' && marks.notes}
          {item.file && <FileBar item={item} />}
          {item.webUrl && item.kind !== 'newsletter' && item.kind !== 'ai' && (!item.file || item.file.type === 'application/pdf') && (
            <FetchPage
              item={item}
              onFetched={async () => {
                const i = await api.item(item.id);
                const b = await api.itemBody(item.id, i.bodyVersion);
                if (openId.current !== i.id) return;
                setItem(i);
                setBody(b);
              }}
            />
          )}
          {hasRemoteImages && !loadImages && (
            <div className="reader__images">
              <span>
                <IconImage size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                Images are blocked so the sender can't see you opened this.
              </span>
              <span className="inline">
                <button className="btn btn--small" onClick={() => setLoadImages(true)}>
                  Load
                </button>
                {item.sourceId && (
                  <button className="btn btn--ghost btn--small" onClick={allowImagesForSource}>
                    Always
                  </button>
                )}
              </span>
            </div>
          )}
          {sponsoredCount > 0 && getHideSponsored() && (
            <div className="reader__images">
              <span>
                {sponsoredCount} sponsored section{sponsoredCount === 1 ? '' : 's'} {showSponsored ? 'shown' : 'hidden'}.
              </span>
              <button className="btn btn--small" onClick={() => setShowSponsored((v) => !v)}>
                {showSponsored ? 'Hide' : 'Show'}
              </button>
            </div>
          )}
        </div>
      )}

      {keys.bar}

      <div className="reader__body">
        {picture && <PictureViewer src={picture} alt="" onClose={closePicture} />}
        {missingPicture && (
          <figure className="reader__picture">
            <RowPicture src={missingPicture.src} alt={missingPicture.alt ?? missingPicture.title ?? ''} />
            {missingPicture.title && <figcaption>{missingPicture.title}</figcaption>}
          </figure>
        )}
        {body?.html ? (
          <EmailBody
            html={body.html}
            loadImages={loadImages}
            fontSize={fontSize}
            hideSponsored={hideSponsored}
            onSponsored={setSponsoredCount}
            adTail={adTail}
            showAdTail={showAdTail}
            onAdTail={setAdTailFound}
            onLinkClick={onLinkClick}
            highlights={marks.articleHighlights}
            activeHighlight={marks.sheet}
            onRoot={marks.setRoot}
            onHighlightTap={marks.openSheet}
            onInternalLink={(path) => navigate(path)}
            onPictureOpen={setPicture}
            onMissing={marks.setMissing}
            onDrawn={keys.onDrawn}
            onKeyTap={keys.onKeyTap}
          />
        ) : body?.text ? (
          <TextBody
            text={textTailAt !== null && !showAdTail ? body.text.slice(0, textTailAt).trimEnd() : body.text}
            fontSize={fontSize}
            highlights={marks.articleHighlights}
            activeHighlight={marks.sheet}
            onRoot={marks.setRoot}
            onHighlightTap={marks.openSheet}
            onMissing={marks.setMissing}
            onDrawn={keys.onDrawn}
            onKeyTap={keys.onKeyTap}
          />
        ) : item ? (
          <p className="muted">{item.kind === 'newsletter' ? 'This email has no readable body.' : 'No saved copy of this post; open the live page.'}</p>
        ) : (
          !error && <div className="spinner">Loading…</div>
        )}
        {tailHidden && item && (
          <div className="adtail-note">
            <span>{showAdTail ? 'The ad at the end is shown (outlined).' : 'An ad at the end of this article is hidden.'}</span>
            <span className="inline">
              <button className="btn btn--small" onClick={() => setShowAdTail((v) => !v)}>
                {showAdTail ? 'Hide' : 'Show'}
              </button>
              <button className="btn btn--ghost btn--small" onClick={() => void adTailWrong()} title="Show the whole article from now on">
                Not an ad
              </button>
            </span>
          </div>
        )}
        {keys.below}
        {item && !item.story && item.hasNear && (
          <NearLinks
            itemId={item.id}
            onJoined={async () => {
              const joined = await api.item(item.id);
              if (openId.current !== joined.id) return;
              setItem(joined);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}
        {marks.place === 'bottom' && marks.notes}
        {item && item.listUnsubscribe && <Unsubscribe item={item} onChanged={onChanged} />}
        {item && (
          <DeleteItem
            item={item}
            onDeleted={() => {
              onChanged();
              goBack(navigate);
            }}
          />
        )}
      </div>

      <div className="reader__actions">
        <button className={item?.savedAt ? 'active' : ''} disabled={!item} onClick={() => void act(item?.savedAt ? 'unsave' : 'save')}>
          <IconBookmark />
          {item?.savedAt ? 'Saved' : 'Save'}
        </button>
        <button
          className={item?.interestingAt ? 'active' : ''}
          disabled={!item}
          title="Interesting: this was worth it. Helps the Top sort and digest learn what you value."
          onClick={() => void act(item?.interestingAt ? 'uninteresting' : 'interesting')}
        >
          <IconStar filled={Boolean(item?.interestingAt)} />
          {item?.interestingAt ? 'Starred' : 'Star'}
        </button>
        <button disabled={!item} onClick={() => void act(item?.status === 'archived' ? 'unarchive' : 'archive')}>
          <IconArchive />
          {item?.status === 'archived' ? 'Unarchive' : 'Archive'}
        </button>
        <button disabled={!item} onClick={() => void act(item?.readAt ? 'unread' : 'read')}>
          <IconCheck />
          {item?.readAt ? 'Mark unread' : 'Mark read'}
        </button>
        {item?.originItemId ? (
          <Link to={`/item/${item.originItemId}`}>
            <IconExternal />
            Original article
          </Link>
        ) : item?.webUrl ? (
          <a href={liveLink(item.webUrl)} target="_blank" rel="noopener noreferrer" onClick={() => api.event(id, { type: 'open_original', device: isPhone() })}>
            <IconExternal />
            {item.kind === 'newsletter' ? 'Web version' : 'Live page'}
          </a>
        ) : item?.file?.kept ? (
          <a href={api.fileUrl(id)} target="_blank" rel="noopener noreferrer" onClick={() => api.event(id, { type: 'open_original', device: isPhone() })}>
            <IconExternal />
            {item.file.type === 'application/pdf' ? 'PDF' : 'File'}
          </a>
        ) : (
          <a href={api.rawUrl(id)} download onClick={() => api.event(id, { type: 'open_original', device: isPhone() })}>
            <IconExternal />
            Original
          </a>
        )}
        <Link to="/" style={{ color: 'var(--muted)' }}>
          <IconBack />
          Inbox
        </Link>
      </div>
      {marks.overlays}
      {keys.overlays}
      {bbToast && (
        <div className="toast" role="status">
          {bbToast}
          <button
            className="toast__undo"
            onClick={() => {
              setBbToast(null);
              setBbSheet(true);
            }}
          >
            Change
          </button>
        </div>
      )}
      {bbSheet && item && (
        <BringBackSheet dueAt={item.bringBack?.dueAt ?? null} onPick={(d) => void pickBringBack(d)} onClose={() => setBbSheet(false)} />
      )}
    </div>
  );
}

const ROOTLESS: (ShadowRoot | HTMLElement)[] = [];

/**
 * Highlights in the open article: loading them, the selection bar, the sheet
 * for a tapped highlight, the AI notes card, and checking for answers while
 * the PC works on them.
 */
function useHighlights(itemId: string, jumpTo: string | null) {
  const [data, setData] = useState<ItemHighlights>({ highlights: [], asks: [], helperLastSeenAt: null });
  const [presets, setPresets] = useState<AskPreset[]>([]);
  const [missing, setMissingState] = useState<string[]>([]);
  const [sheet, setSheet] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const roots = useRef<(ShadowRoot | HTMLElement)[]>(ROOTLESS);
  const [articleRoot, setArticleRoot] = useState<ShadowRoot | HTMLElement | null>(null);
  const [summaryRoot, setSummaryRootState] = useState<HTMLElement | null>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const place = getNotesPlace();
  const selection = useArticleSelection(useCallback(() => roots.current, []));

  const refresh = useCallback(() => {
    api
      .highlights(itemId)
      .then(setData)
      .catch(() => undefined);
  }, [itemId]);

  useEffect(() => {
    setData({ highlights: [], asks: [], helperLastSeenAt: null });
    setMissingState([]);
    setSheet(null);
    roots.current = ROOTLESS;
    setArticleRoot(null);
    refresh();
  }, [itemId, refresh]);

  useEffect(() => {
    api
      .askPresets()
      .then(setPresets)
      .catch(() => undefined);
  }, []);

  // While the PC works on an answer, look for it every few seconds (only while the app is on screen).
  const waiting = data.asks.some((a) => a.status === 'pending' || a.status === 'working');
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(() => document.visibilityState === 'visible' && refresh(), 4000);
    return () => window.clearInterval(t);
  }, [waiting, refresh]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const setRoot = useCallback((r: ShadowRoot | HTMLElement) => setArticleRoot(r), []);
  const setSummaryRoot = useCallback((r: HTMLElement | null) => setSummaryRootState(r), []);
  useEffect(() => {
    roots.current = [articleRoot, summaryRoot].filter((r): r is ShadowRoot | HTMLElement => r !== null);
  }, [articleRoot, summaryRoot]);

  // Highlights made in the AI summary are stored like any other; tell them
  // apart by which text they fit best (the summary, or the article itself).
  const { articleHighlights, summaryHighlights } = useMemo(() => {
    if (!summaryRoot) return { articleHighlights: data.highlights, summaryHighlights: [] };
    const inArticle: typeof data.highlights = [];
    const inSummary: typeof data.highlights = [];
    for (const h of data.highlights) {
      const s = matchScore(summaryRoot, h);
      const a = articleRoot ? matchScore(articleRoot, h) : 0;
      (s > a ? inSummary : inArticle).push(h);
    }
    return { articleHighlights: inArticle, summaryHighlights: inSummary };
  }, [data.highlights, articleRoot, summaryRoot]);
  const setMissing = useCallback((ids: string[]) => {
    setMissingState((prev) => (prev.join() === ids.join() ? prev : ids));
  }, []);
  const markSummary = useCallback(
    // Every highlight sent here was found in the summary, so nothing goes missing.
    (el: HTMLElement) => void applyMarks(el, summaryHighlights, sheet),
    [summaryHighlights, sheet],
  );
  const openSheet = useCallback((id: string) => setSheet(id), []);

  function reveal(highlightId: string) {
    for (const r of roots.current) if (revealMark(r, highlightId)) return true;
    return false;
  }

  // Opened from the Highlights page: scroll to that highlight once the article and its marks are in.
  const jumped = useRef<string | null>(null);
  const hasJumpTarget = jumpTo !== null && data.highlights.some((h) => h.id === jumpTo);
  useEffect(() => {
    if (!jumpTo || !hasJumpTarget || jumped.current === `${itemId}:${jumpTo}`) return;
    let tries = 0;
    const t = window.setInterval(() => {
      const done = roots.current.some((r) => revealMark(r, jumpTo));
      if (done || ++tries > 20) {
        window.clearInterval(t);
        jumped.current = `${itemId}:${jumpTo}`;
      }
    }, 250);
    return () => window.clearInterval(t);
  }, [itemId, jumpTo, hasJumpTarget]);

  function showNotes(highlightId: string) {
    setSheet(null);
    setFlash(highlightId);
    window.setTimeout(() => setFlash(null), 2500);
    if (!data.asks.some((a) => a.highlightId === highlightId)) notesRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  async function highlight() {
    const anchor = selection.capture?.anchor;
    if (!anchor) return;
    setBusy(true);
    try {
      const h = await api.addHighlight(itemId, anchor);
      setData((d) => ({ ...d, highlights: [...d.highlights, h] }));
      selection.clear();
    } catch (err) {
      setToast(err instanceof Error ? `Couldn't highlight: ${err.message}` : "Couldn't highlight");
    } finally {
      setBusy(false);
      selection.release();
    }
  }

  async function ask(presetId: string | null, output: AskOutputPref, question?: string, highlightId?: string) {
    const anchor = highlightId ? undefined : selection.capture?.anchor;
    if (!highlightId && !anchor) return;
    setBusy(true);
    try {
      const res = await api.ask({ itemId, highlightId, highlight: anchor, presetId, question, output });
      setData((d) => ({
        ...d,
        highlights: d.highlights.some((h) => h.id === res.highlight.id) ? d.highlights : [...d.highlights, res.highlight],
        asks: [...d.asks, res.ask],
      }));
      selection.clear();
      setSheet(null);
      setToast(
        res.ask.output === 'item'
          ? `${res.ask.label}: asked your PC. The answer will arrive as a new article in your inbox.`
          : `${res.ask.label}: asked your PC. The answer will appear in AI notes${place === 'bottom' ? ' at the end' : ''}.`,
      );
      refresh();
    } catch (err) {
      setToast(err instanceof Error ? `Couldn't ask: ${err.message}` : "Couldn't ask");
    } finally {
      setBusy(false);
      selection.release();
    }
  }

  async function remove(highlightId: string) {
    setSheet(null);
    setData((d) => ({ ...d, highlights: d.highlights.filter((h) => h.id !== highlightId), asks: d.asks.filter((a) => a.highlightId !== highlightId) }));
    await api.deleteHighlight(highlightId).catch(() => refresh());
  }

  const visibleAsks = data.asks;
  const noteCount = visibleAsks.filter((a) => a.output !== 'item').length;
  const sheetHighlight = sheet ? data.highlights.find((h) => h.id === sheet) : undefined;

  const notes = (
    <div ref={notesRef}>
      <AiNotes
        highlights={data.highlights}
        asks={visibleAsks}
        missing={missing}
        helperLastSeenAt={data.helperLastSeenAt}
        flash={flash}
        onReveal={reveal}
        onChanged={refresh}
        api={api}
      />
    </div>
  );

  const overlays = (
    <>
      {selection.capture && !sheet && (
        <SelectionBar
          capture={selection.capture}
          presets={presets}
          busy={busy}
          hold={selection.hold}
          onHighlight={() => void highlight()}
          onAsk={(presetId, output, question) => void ask(presetId, output, question)}
          onClose={selection.clear}
        />
      )}
      {sheetHighlight && (
        <HighlightSheet
          highlight={sheetHighlight}
          asks={visibleAsks.filter((a) => a.highlightId === sheetHighlight.id)}
          presets={presets}
          busy={busy}
          onAsk={(presetId, output, question) => void ask(presetId, output, question, sheetHighlight.id)}
          onShowNotes={() => showNotes(sheetHighlight.id)}
          onDelete={() => void remove(sheetHighlight.id)}
          onClose={() => setSheet(null)}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );

  return {
    data,
    capture: selection.capture,
    sheet,
    place,
    noteCount,
    notes,
    overlays,
    setRoot,
    setMissing,
    articleHighlights,
    articleRoot,
    /** A highlight made elsewhere (a kept key sentence): show it straight away. */
    added: (h: Highlight) => setData((d) => (d.highlights.some((x) => x.id === h.id) ? d : { ...d, highlights: [...d.highlights, h] })),
    summary: { setRoot: setSummaryRoot, mark: markSummary, key: summaryHighlights.map((h) => h.id).join(',') + ':' + (sheet ?? '') },
    openSheet,
    scrollToNotes: () => notesRef.current?.scrollIntoView({ behavior: 'smooth' }),
  };
}

type Marks = ReturnType<typeof useHighlights>;

/**
 * The AI summary's text, drawn by hand (like TextBody) so highlight marks can
 * split its text without upsetting React. Text selected here gets the same
 * Highlight and Ask bar as the article.
 */
function SummaryText({ item, marks }: { item: ItemSummary; marks: Marks }) {
  const ref = useRef<HTMLDivElement>(null);
  const { setRoot, mark } = marks.summary;
  const textKey = JSON.stringify([item.summary, item.keyPoints, item.whyItMatters, item.background]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const parts: Node[] = [];
    const para = (cls: string, text: string, label?: string) => {
      const p = document.createElement('p');
      p.className = cls;
      if (label) {
        const b = document.createElement('strong');
        b.textContent = label;
        p.append(b, ' ');
      }
      p.append(text);
      parts.push(p);
    };
    if (item.summary) para('quick__lead', item.summary);
    if (item.keyPoints.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'quick__list';
      for (const k of item.keyPoints) {
        const li = document.createElement('li');
        li.textContent = k;
        ul.append(li);
      }
      parts.push(ul);
    }
    if (item.whyItMatters) para('ai__why', item.whyItMatters, 'Why it matters:');
    if (item.background) para('ai__why', item.background, 'Background:');
    el.replaceChildren(...parts);
    setRoot(el);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textKey]);
  useEffect(() => () => setRoot(null), [setRoot]);
  useEffect(() => {
    if (ref.current) mark(ref.current);
  }, [textKey, mark, marks.summary.key]);
  return (
    <div
      ref={ref}
      className="ai__text"
      onClick={(e) => {
        const m = (e.target as HTMLElement).closest('mark[data-hl]') as HTMLElement | null;
        const sel = document.getSelection();
        if (m && (!sel || sel.isCollapsed)) marks.openSheet(m.dataset.hl!);
      }}
    />
  );
}

/** The AI summary from the PC helper, with who wrote it and a thumbs up/down. */
function AiSummary({ item, onItem, marks }: { item: ItemSummary; onItem: (i: ItemSummary) => void; marks: Marks }) {
  const [advice, setAdvice] = useState(false);
  const [redoing, setRedoing] = useState(false);
  const rating = item.ai?.rating ?? null;

  async function rate(value: 1 | -1) {
    if (!item.ai) return;
    const next = rating === value ? null : value;
    onItem({ ...item, ai: { ...item.ai, rating: next } });
    await api.rateItem(item.id, next ?? 0).catch(() => undefined);
    if (next === -1) {
      const res = await api.aiAdvice(item.id).catch(() => null);
      setAdvice(Boolean(res?.suggestOff));
    } else {
      setAdvice(false);
    }
  }

  async function redo() {
    setRedoing(true);
    await api.redoItem(item.id).catch(() => undefined);
    onItem({ ...item, aiStatus: 'pending' });
  }

  return (
    <section className="card ai" aria-label="AI summary">
      <span className="label" style={{ color: 'var(--teal-ink)' }}>
        AI summary
      </span>
      <SummaryText item={item} marks={marks} />
      {item.thinContent && <p className="hint" style={{ margin: 0 }}>This issue is mostly a teaser; the full story is on the website.</p>}
      {item.coverage.length > 0 && (
        <div className="ai__why">
          <strong>Other coverage:</strong>
          <ul className="quick__list">
            {item.coverage.map((c) => (
              <li key={c.url}>
                <a href={c.url} target="_blank" rel="noopener noreferrer nofollow">
                  {c.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="ai__foot">
        {item.ai && <p className="attribution">{aiAttribution(item.ai)}</p>}
        <div className="inline">
          <button className="iconbtn iconbtn--small" aria-label="Good summary" aria-pressed={rating === 1} onClick={() => void rate(1)}>
            <IconThumbUp size={18} />
          </button>
          <button className="iconbtn iconbtn--small" aria-label="Poor summary" aria-pressed={rating === -1} onClick={() => void rate(-1)}>
            <IconThumbDown size={18} />
          </button>
          <button className="quick__toggle" disabled={redoing || item.aiStatus === 'pending'} onClick={() => void redo()}>
            {redoing || item.aiStatus === 'pending' ? 'Queued' : 'Redo'}
          </button>
        </div>
      </div>
      {advice && item.sourceId && (
        <p className="hint" style={{ margin: 0 }}>
          The last few AI summaries from this newsletter weren't useful.{' '}
          <Link to={`/source/${item.sourceId}`}>Turn AI off for it?</Link>
        </p>
      )}
    </section>
  );
}

/**
 * The rules-based summary every item gets: the sender's preview line plus the
 * headings and main story links in the issue. Folds away under an AI summary.
 */
function QuickSummary({
  preview,
  html,
  folded,
  pending,
  onLinkClick,
}: {
  preview: string | null;
  html: string | null;
  folded: boolean;
  /** An AI summary is on its way from the PC. */
  pending: boolean;
  onLinkClick: (href: string) => void;
}) {
  const [open, setOpen] = useState(!folded);
  const [showOutline, setShowOutline] = useState(() => readFlag(OUTLINE_KEY));
  const outline = useMemo(() => (html ? outlineOf(html) : { headings: [], links: [] }), [html]);
  useEffect(() => setOpen(!folded), [folded]);
  const headings = outline.headings.length > 1 ? outline.headings : [];
  const outlineCount = headings.length + outline.links.length;
  if (!preview && outlineCount === 0) return null;

  function toggleOutline() {
    setShowOutline((v) => {
      writeFlag(OUTLINE_KEY, !v);
      return !v;
    });
  }

  return (
    <section className="card quick" aria-label="Quick summary">
      <span className="label" style={{ color: 'var(--teal-ink)' }}>
        Quick summary
      </span>
      {folded && (
        <button className="quick__toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? 'Hide' : 'Show'}
        </button>
      )}
      {open && (
        <>
          {preview && <p className="quick__lead">{preview}</p>}
          {outlineCount > 0 && (
            <button className="quick__toggle" onClick={toggleOutline} aria-expanded={showOutline}>
              {showOutline ? 'Hide' : 'Show'} what's in this issue ({outlineCount})
            </button>
          )}
          {showOutline && headings.length > 0 && (
            <>
              <span className="label">In this issue</span>
              <ul className="quick__list">
                {headings.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </>
          )}
          {showOutline && outline.links.length > 0 && (
            <>
              <span className="label">Main links</span>
              <ul className="quick__list">
                {outline.links.map((l) => (
                  <li key={l.href + l.text}>
                    <a href={l.href} target="_blank" rel="noopener noreferrer nofollow" onClick={() => onLinkClick(l.href)}>
                      {l.text}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="attribution">Quick summary (no AI){pending ? ' · AI summary waiting for your PC' : ''}</p>
        </>
      )}
    </section>
  );
}

/** Whether the "what's in this issue" lists start open, remembered on this device. */
const OUTLINE_KEY = 'reader:showOutline';

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Storage unavailable; the choice just isn't remembered.
  }
}

/**
 * One-tap unsubscribe. With one-click support the Worker does it in place;
 * otherwise the sender's link (or mailto) opens and the source is still marked.
 */
function Unsubscribe({ item, onChanged }: { item: ItemSummary; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<UnsubscribeResult | null>(null);
  const [archived, setArchived] = useState<number | null>(null);

  async function run() {
    if (!window.confirm(`Unsubscribe from ${item.sourceName ?? item.fromEmail ?? 'this newsletter'}?`)) return;
    setBusy(true);
    try {
      const r = await api.unsubscribe(item.id);
      setResult(r);
      if (!r.done) {
        const target = r.url ?? r.mailto;
        if (target) window.open(target, '_blank', 'noopener');
      }
    } catch (err) {
      setResult({ done: false, url: null, mailto: null, error: err instanceof Error ? err.message : 'Failed' });
    } finally {
      setBusy(false);
    }
  }

  async function archiveAll() {
    if (!item.sourceId) return;
    const r = await api.sourceBulk(item.sourceId, 'archive-all').catch(() => null);
    setArchived(r?.changed ?? 0);
    onChanged();
  }

  return (
    <div className="unsub">
      {!result ? (
        <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => void run()}>
          {busy ? 'Unsubscribing…' : item.oneClickUnsubscribe ? 'Unsubscribe (one tap)' : 'Unsubscribe'}
        </button>
      ) : (
        <p className="hint" style={{ margin: 0 }}>
          {result.done
            ? 'Unsubscribed. The sender confirmed it; a last issue or two may still arrive.'
            : result.url || result.mailto
              ? "The sender's unsubscribe page opened in a new tab; finish it there."
              : `Could not unsubscribe: ${result.error ?? 'no link in the email'}.`}
          {item.sourceId && archived === null && (
            <>
              {' '}
              <button className="quick__toggle" onClick={() => void archiveAll()}>
                Archive all its issues
              </button>
            </>
          )}
          {archived !== null && ` Archived ${archived} issue${archived === 1 ? '' : 's'}.`}
        </p>
      )}
    </div>
  );
}

/**
 * Where the reading line (a third of the way down the screen) sits: on the AI
 * summary card, in the article, or elsewhere (title, chips, buttons). While the
 * article hasn't reached the line yet, a summary that is on screen counts.
 */
function readingZone(): 'summary' | 'article' | 'other' {
  const line = window.innerHeight * 0.33;
  const summary = document.querySelector('.reader__head section.ai')?.getBoundingClientRect();
  const article = document.querySelector('.reader__body')?.getBoundingClientRect();
  if (summary && summary.top <= line && summary.bottom >= line) return 'summary';
  if (article && article.top <= line && article.bottom > 0) return 'article';
  if (summary && summary.bottom > 0 && summary.top < window.innerHeight) return 'summary';
  return 'other';
}

/**
 * Logs an "open" when the item appears, then active reading seconds (in all, and
 * split between the AI summary and the article) and the furthest scroll position
 * when the reader leaves or the tab is hidden.
 */
function useReadingTracker(id: string, ready: boolean) {
  const seconds = useRef(0);
  const summarySecs = useRef(0);
  const articleSecs = useRef(0);
  const maxScroll = useRef(0);
  const lastActivity = useRef(Date.now());

  useEffect(() => {
    if (!ready) return;
    seconds.current = 0;
    summarySecs.current = 0;
    articleSecs.current = 0;
    maxScroll.current = 0;
    lastActivity.current = Date.now();
    const device = isPhone();
    api.event(id, { type: 'open', device, place: openedFrom() });

    const tick = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastActivity.current > 60_000) return; // idle: stop counting
      seconds.current += 1;
      const zone = readingZone();
      if (zone === 'summary') summarySecs.current += 1;
      else if (zone === 'article') articleSecs.current += 1;
    }, 1000);

    const activity = () => {
      lastActivity.current = Date.now();
      const doc = document.documentElement;
      const total = doc.scrollHeight - window.innerHeight;
      if (total > 0) {
        const pct = Math.round(((window.scrollY + window.innerHeight) / doc.scrollHeight) * 100);
        maxScroll.current = Math.max(maxScroll.current, Math.min(100, pct));
      } else {
        maxScroll.current = 100;
      }
    };
    activity();

    const flush = () => {
      if (seconds.current >= 2) {
        api.event(id, { type: 'read_time', value: seconds.current, device });
        // Both, even at 0: it records that this visit was split, for the source's value.
        api.event(id, { type: 'summary_time', value: summarySecs.current, device });
        api.event(id, { type: 'article_time', value: articleSecs.current, device });
      }
      if (maxScroll.current > 0) api.event(id, { type: 'finish', value: maxScroll.current, device });
      seconds.current = 0;
      summarySecs.current = 0;
      articleSecs.current = 0;
      maxScroll.current = 0;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };

    window.addEventListener('scroll', activity, { passive: true });
    window.addEventListener('pointerdown', activity, { passive: true });
    window.addEventListener('keydown', activity);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);

    return () => {
      window.clearInterval(tick);
      window.removeEventListener('scroll', activity);
      window.removeEventListener('pointerdown', activity);
      window.removeEventListener('keydown', activity);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [id, ready]);
}

const READ_VIA_LABEL: Record<NonNullable<ItemSummary['readVia']>, string> = {
  reader: 'Read',
  swipe: 'Marked read',
  bulk: 'Marked read with its newsletter',
  digest: 'Marked read from the digest',
  not_interested: 'Marked not interested',
  catchup: 'Cleared in the morning catch-up',
};

/** "Read on phone, Thu 30 Oct 9:12" or "Marked read from the digest on desktop, …". */
function readLabel(item: ItemSummary): string {
  const how = item.readVia ? READ_VIA_LABEL[item.readVia] : 'Read';
  const where = item.readDevice ? ` on ${item.readDevice}` : '';
  return `${how}${where}, ${item.readAt ? longDate(item.readAt) : ''}`.replace(/, $/, '');
}

/** A page that was a file (a PDF, a picture): open the file itself, from the app's own copy when it keeps one. */
function FileBar({ item }: { item: ItemSummary }) {
  const file = item.file!;
  const href = file.kept ? api.fileUrl(item.id) : item.webUrl;
  if (!href) return null;
  const isPdf = file.type === 'application/pdf';
  return (
    <div className="reader__images">
      <span>{isPdf ? (item.wordCount ? 'Read from a PDF. Open it for the exact layout.' : 'This is a PDF.') : `This is a ${file.label}.`}</span>
      <a className="btn btn--small" style={{ whiteSpace: 'nowrap' }} href={href} target="_blank" rel="noopener noreferrer">
        {isPdf ? 'Open PDF' : 'Open file'}
      </a>
    </div>
  );
}

/**
 * Delete, at the very end of the article: rare, so it's out of the way and asks
 * first. The list it goes back to offers Undo for a few seconds.
 */
function DeleteItem({ item, onDeleted }: { item: ItemSummary; onDeleted: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (item.status === 'dropped') return null;

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteItem(item.id);
      noteDeleted(item.id, item.subject);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete it');
      setBusy(false);
    }
  }

  return (
    <div className="reader__delete">
      {asking ? (
        <>
          <span>
            Delete this {item.savedPage ? 'page' : item.kind === 'newsletter' ? 'issue' : 'post'} for good? Its saved copy, highlights and notes go too.
          </span>
          <span className="inline">
            <button className="btn btn--small btn--danger" disabled={busy} onClick={() => void remove()}>
              {busy ? 'Deleting…' : 'Delete'}
            </button>
            <button className="btn btn--ghost btn--small" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </button>
          </span>
        </>
      ) : (
        <button className="btn btn--ghost btn--small" onClick={() => setAsking(true)}>
          Delete…
        </button>
      )}
      {error && <span className="error">{error}</span>}
    </div>
  );
}

/**
 * "Fetch full page": the PC fetches the post's web page again and its article
 * replaces the saved copy. Checks back every 10 seconds while it waits.
 */
function FetchPage({ item, onFetched }: { item: ItemSummary; onFetched: () => Promise<void> }) {
  const [status, setStatus] = useState<FetchPageStatus | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fetched = useRef(onFetched);
  fetched.current = onFetched;

  useEffect(() => {
    let stop = false;
    api
      .fetchPageStatus(item.id)
      .then((s) => !stop && setStatus(s))
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [item.id]);

  useEffect(() => {
    if (!status?.pending) return;
    const started = Date.now();
    const timer = setInterval(() => {
      api
        .fetchPageStatus(item.id)
        .then(async (s) => {
          if (s.pending && Date.now() - started < 10 * 60_000) return;
          setStatus(s);
          if (!s.pending && !s.error) {
            await fetched.current();
            setNote('Fetched: this is the page as it is now.');
          }
        })
        .catch(() => undefined);
    }, 10_000);
    return () => clearInterval(timer);
  }, [status?.pending, item.id]);

  async function start(human = false) {
    setNote(null);
    try {
      setStatus(await api.fetchPage(item.id, human));
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not ask for the page');
    }
  }

  const label = item.hasHtml ? 'Fetch full page again' : 'Fetch full page';
  return (
    <div className="reader__images">
      <span>
        {status?.pending
          ? status.human
            ? 'The page is open in a browser window on your PC. Pass the check there and close the window: the article comes in after.'
            : status.helperOnline
              ? 'Fetching the page on your PC…'
              : 'Waiting for your PC to come online to fetch the page…'
          : status?.error
            ? `Last try: ${status.error}`
            : (note ?? 'Only a summary or the wrong text? Your PC can fetch the whole article from the web page.')}
      </span>
      {!status?.pending && (
        <button className="btn btn--small" onClick={() => void start()}>
          {status?.error ? 'Try again' : label}
        </button>
      )}
      {!status?.pending && status?.canPass && (
        <button className="btn btn--small" onClick={() => void start(true)} title="Opens the page in a browser window on your PC for you to pass the check">
          Pass the check on my PC
        </button>
      )}
    </div>
  );
}

