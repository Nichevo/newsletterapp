import { adoptSwipeDistances } from './prefs';
import { DEFAULT_NEWS, NO_PROBLEMS, NO_SECURITY, NO_STATUS, type Counts, type Me } from '@newsletterapp/shared';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { placeOf, setOpenedFrom } from './openedFrom';
import { ApiError, SIGNIN_NEEDED, api, rememberMe, rememberedMe, signInAgain } from './api';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TabBar } from './components/TabBar';
import { AddPage } from './pages/Add';
import { AskPage } from './pages/Ask';
import { AiSettingsPage } from './pages/AiSettings';
import { AiUsagePage } from './pages/AiUsage';
import { HighlightsPage } from './pages/Highlights';
import { HighlightPromptsPage } from './pages/HighlightPrompts';
import { WebSearchPage } from './pages/WebSearch';
import { PcSitesPage } from './pages/PcSites';
import { PcFetchStatsPage } from './pages/PcFetchStats';
import { ReviewPage } from './pages/Review';
import { CatchUpRoute, CatchUpThemePage } from './pages/CatchUp';
import { ExpiredPage } from './pages/Expired';
import { ExpirySettingsPage } from './pages/ExpirySettings';
import { InboxPage } from './pages/Inbox';
import { NewsPage } from './pages/News';
import { NewsStoryPage } from './pages/NewsStory';
import { ReaderPage } from './pages/Reader';
import { KeySentencesPage } from './pages/KeySentences';
import { setKeysShown } from './keySentences';
import { SendersPage } from './pages/Senders';
import { SendPagesPage } from './pages/SendPages';
import { SettingsPage } from './pages/Settings';
import { SourcePage } from './pages/Source';
import { ExportPage } from './pages/Export';
import { SearchPage } from './pages/Search';
import { SourcesPage } from './pages/Sources';
import { SuggestedPage } from './pages/Suggested';
import { FollowListPage, FollowLookupPage } from './pages/Follow';
import { SuggestedLearntPage } from './pages/SuggestedLearnt';
import { ReadingStatsPage } from './pages/ReadingStats';
import { StatsPage } from './pages/Stats';
import { TagPagePage } from './pages/Tag';
import { TagsPage } from './pages/Tags';
import { StoriesPage, StoryPagePage } from './pages/Story';
import { StoryStatsPage } from './pages/StoryStats';
import { BalanceStatsPage } from './pages/BalanceStats';
import { BiasSettingsPage } from './pages/BiasSettings';
import { LinkPage, StudiesPage, StudyPage } from './pages/Studies';
import { KeyStatsPage } from './pages/KeyStats';
import { StatusIncidentPagePage, StatusPage } from './pages/Status';
import { StatusSettingsPage } from './pages/StatusSettings';
import { AppLogPage } from './pages/AppLog';
import { SecurityBreachPagePage, SecurityMailPagePage, SecurityPage } from './pages/Security';
import { AddPastBreachesPage, SecuritySettingsPage } from './pages/SecuritySettings';

// The Topics map pulls in the chart layout code, so it loads only when opened.
const TopicsPage = lazy(() => import('./pages/Topics').then((m) => ({ default: m.TopicsPage })));

export type { Counts };

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [authError, setAuthError] = useState<ApiError | null>(null);
  const [counts, setCounts] = useState<Counts>({ inbox: 0, unread: 0, saved: 0, interesting: 0, pendingSenders: 0, status: NO_STATUS, security: NO_SECURITY, problems: NO_PROBLEMS });
  const location = useLocation();
  // Where the next article is opened from. The inbox lists say so themselves, with their sort.
  const navType = useNavigationType();
  const lastPath = useRef(location.pathname);
  useEffect(() => {
    const path = location.pathname;
    const was = lastPath.current;
    lastPath.current = path;
    if (path.startsWith('/item/')) {
      // A link in one article to another; Previous and Next replace the address, so they keep the list's place.
      if (was.startsWith('/item/') && was !== path && navType === 'PUSH') setOpenedFrom('article');
    } else if (!['/', '/saved', '/saved/interesting'].includes(path)) setOpenedFrom(placeOf(path));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);
  // Cloudflare Access sign-in ran out on this device: every call fails until it signs in again.
  const [signinNeeded, setSigninNeeded] = useState(false);
  useEffect(() => {
    const on = () => setSigninNeeded(true);
    window.addEventListener(SIGNIN_NEEDED, on);
    return () => window.removeEventListener(SIGNIN_NEEDED, on);
  }, []);

  const refreshCounts = useCallback(() => {
    api.counts().then(setCounts).catch(() => undefined);
  }, []);

  // The app couldn't be reached on opening ('offline'), or answered with an error ('trouble'): opened
  // with what this device remembers meanwhile. Once it's back, the page on screen loads afresh.
  const [unreachable, setUnreachable] = useState<'offline' | 'trouble' | null>(null);
  const wasUnreachable = useRef(false);
  const [round, setRound] = useState(0);

  const start = useCallback(() => {
    const use = (m: Me) => {
      // Swipe distances saved with the account win over whatever this browser kept (or lost).
      adoptSwipeDistances(m.swipe);
      setMe(m);
      setKeysShown(m.keySentencesOn);
      setAuthError(null);
    };
    api
      .me()
      .then((m) => {
        rememberMe(m);
        use(m);
        setUnreachable(null);
        if (wasUnreachable.current) setRound((n) => n + 1);
        wasUnreachable.current = false;
        refreshCounts();
      })
      .catch((err: unknown) => {
        const problem = err instanceof ApiError ? err : new ApiError(err instanceof Error ? err.message : 'Something went wrong', 0);
        // No connection, or the server is having trouble: not a reason to keep you out.
        const known = problem.status === 0 || (problem.status >= 500 && problem.code !== 'setup') ? rememberedMe() : null;
        if (known) {
          use(known);
          setUnreachable(problem.status >= 500 && problem.code !== 'offline' ? 'trouble' : 'offline');
          wasUnreachable.current = true;
        } else setAuthError(problem);
      });
  }, [refreshCounts]);
  useEffect(start, [start]);

  // Try again by itself when the connection returns or the app comes back to the screen.
  const waiting = unreachable !== null || (authError !== null && authError.code !== 'setup');
  useEffect(() => {
    if (!waiting) return;
    const again = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) start();
    };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [waiting, start]);

  // Not on opening an article: the reader shows no counts, and the inbox refreshes them on the way back.
  useEffect(() => {
    if (me && !location.pathname.startsWith('/item/')) refreshCounts();
  }, [location.pathname, me, refreshCounts]);

  if (authError) return <SetupNotice error={authError} onRetry={start} />;
  if (!me) return <div className="spinner">Loading…</div>;

  // Remembered from before News or one of its switches existed, it may be missing.
  const news = { ...DEFAULT_NEWS, ...me.news };
  const isReader = location.pathname.startsWith('/item/');

  return (
    <div className="app">
      {signinNeeded && (
        <div className="signin-bar" role="alert">
          <span>Your sign-in on this device has run out. You may be seeing saved copies, and changes won't be kept until you sign in.</span>
          <button className="btn btn--small btn--primary" onClick={signInAgain}>
            Sign in again
          </button>
        </div>
      )}
      {unreachable && !signinNeeded && (
        <div className="signin-bar" role="status">
          <span>
            {unreachable === 'trouble'
              ? 'The app is having trouble answering right now, so some things may not load.'
              : "Can't reach the app right now, so you're seeing what this device saved."}
          </span>
          <button className="btn btn--small" onClick={start}>
            Try again
          </button>
        </div>
      )}
      <ErrorBoundary key={round} path={location.pathname}>
        <Routes>
          <Route path="/" element={<InboxPage key="inbox" mode="inbox" me={me} counts={counts} onChanged={refreshCounts} />} />
          <Route path="/review" element={<ReviewPage on={me.reviewsOn} />} />
          <Route path="/review/day" element={<CatchUpRoute />} />
          <Route path="/review/day/:id/:themeId" element={<CatchUpThemePage />} />
          <Route path="/review/:id" element={<ReviewPage on={me.reviewsOn} />} />
          <Route path="/digest" element={<Navigate to="/review" replace />} />
          {news.on && <Route path="/news" element={<NewsPage settings={news} />} />}
          {news.on && <Route path="/news/:id" element={<NewsStoryPage />} />}
          <Route path="/saved" element={<InboxPage key="saved" mode="saved" me={me} counts={counts} onChanged={refreshCounts} />} />
          <Route
            path="/saved/interesting"
            element={<InboxPage key="interesting" mode="interesting" me={me} counts={counts} onChanged={refreshCounts} />}
          />
          <Route path="/saved/highlights" element={<HighlightsPage />} />
          <Route path="/saved/stories" element={<StoriesPage />} />
          <Route
            path="/saved/topics"
            element={
              <Suspense fallback={<div className="spinner">Loading…</div>}>
                <TopicsPage inSaved />
              </Suspense>
            }
          />
          <Route path="/item/:id" element={<ReaderPage onChanged={refreshCounts} keySentencesOn={me.keySentencesOn} />} />
          <Route path="/senders" element={<SendersPage onChanged={refreshCounts} />} />
          <Route path="/add" element={<AddPage me={me} />} />
          <Route path="/ask" element={<AskPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route
            path="/settings"
            element={
              <SettingsPage
                me={me}
                pendingSenders={counts.pendingSenders}
                onNewsChange={(n) => setMe((m) => (m ? { ...m, news: n } : m))}
                onReviewsChange={(on) => setMe((m) => (m ? { ...m, reviewsOn: on } : m))}
                onGroupChange={(on) => setMe((m) => (m ? { ...m, groupSameNews: on } : m))}
              />
            }
          />
          <Route path="/source/:id" element={<SourcePage />} />
          <Route path="/settings/ai" element={<AiSettingsPage />} />
          <Route path="/settings/ai/usage" element={<AiUsagePage />} />
          <Route path="/settings/ai/highlights" element={<HighlightPromptsPage />} />
          <Route path="/settings/ai/web-search" element={<WebSearchPage />} />
          <Route
            path="/settings/ai/key-sentences"
            element={
              <KeySentencesPage
                onChange={(on) => {
                  setKeysShown(on);
                  setMe((m) => (m ? { ...m, keySentencesOn: on } : m));
                }}
              />
            }
          />
          <Route path="/settings/ai/sites" element={<PcSitesPage />} />
          <Route path="/settings/ai/bias" element={<BiasSettingsPage />} />
          <Route path="/settings/send" element={<SendPagesPage />} />
          <Route path="/settings/sources" element={<SourcesPage />} />
          <Route path="/settings/sources/suggested" element={<SuggestedPage />} />
          <Route path="/settings/sources/follow" element={<FollowListPage />} />
          <Route path="/follow" element={<FollowListPage />} />
          <Route path="/follow/:id" element={<FollowLookupPage />} />
          <Route path="/settings/sources/suggested/learnt" element={<SuggestedLearntPage />} />
          <Route path="/settings/expiry" element={<ExpirySettingsPage onChanged={refreshCounts} />} />
          <Route path="/expired" element={<ExpiredPage onChanged={refreshCounts} />} />
          <Route path="/settings/export" element={<ExportPage />} />
          <Route path="/stats" element={<ReadingStatsPage />} />
          <Route path="/stats/reading" element={<ReadingStatsPage />} />
          <Route path="/stats/ai" element={<StatsPage />} />
          <Route path="/stats/pc" element={<PcFetchStatsPage />} />
          <Route
            path="/stats/topics"
            element={
              <Suspense fallback={<div className="spinner">Loading…</div>}>
                <TopicsPage />
              </Suspense>
            }
          />
          <Route path="/tags" element={<TagsPage />} />
          <Route path="/status" element={<StatusPage onChanged={refreshCounts} />} />
          <Route path="/status/log" element={<AppLogPage />} />
          <Route path="/status/:id" element={<StatusIncidentPagePage />} />
          <Route path="/settings/status" element={<StatusSettingsPage onChanged={refreshCounts} />} />
          <Route path="/security" element={<SecurityPage onChanged={refreshCounts} />} />
          <Route path="/security/breach/:name" element={<SecurityBreachPagePage onChanged={refreshCounts} />} />
          <Route path="/security/mail/:id" element={<SecurityMailPagePage onChanged={refreshCounts} />} />
          <Route path="/settings/security" element={<SecuritySettingsPage onChanged={refreshCounts} />} />
          <Route path="/settings/security/past" element={<AddPastBreachesPage onChanged={refreshCounts} />} />
          <Route path="/story/:id" element={<StoryPagePage />} />
          <Route path="/studies" element={<StudiesPage />} />
          <Route path="/study/:id" element={<StudyPage />} />
          <Route path="/link/:id" element={<LinkPage />} />
          <Route path="/stats/stories" element={<StoryStatsPage />} />
          <Route path="/stats/balance" element={<BalanceStatsPage />} />
          <Route path="/stats/key-sentences" element={<KeyStatsPage />} />
          <Route path="/tag/*" element={<TagPagePage />} />
          <Route path="*" element={<InboxPage key="inbox" mode="inbox" me={me} counts={counts} onChanged={refreshCounts} />} />
        </Routes>
      </ErrorBoundary>
      {!isReader && <TabBar pendingSenders={counts.pendingSenders} showReview={me.reviewsOn} showNews={news.on} />}
    </div>
  );
}

/** The app can't open: not set up, signed out, the wrong account, or no answer. Each says which. */
function SetupNotice({ error, onRetry }: { error: ApiError; onRetry: () => void }) {
  if (error.code === 'setup') {
    return (
      <div className="setup">
        <h1>Almost there</h1>
        <p>The app is deployed but sign-in isn't set up yet. {error.message}</p>
        <p>
          Protect this site with Cloudflare Access, then set <code>ACCESS_TEAM_DOMAIN</code> and <code>ACCESS_AUD</code> as
          described in the README.
        </p>
      </div>
    );
  }
  if (error.status === 401) {
    return (
      <div className="setup">
        <h1>You're signed out</h1>
        <p className="muted">Sign in to carry on where you left off.</p>
        <p>
          <button className="btn btn--small btn--primary" onClick={signInAgain}>
            Sign in
          </button>
        </p>
      </div>
    );
  }
  if (error.status === 403) {
    return (
      <div className="setup">
        <h1>Can't sign you in</h1>
        <p className="muted">{error.message}</p>
        <p>
          <a href="/cdn-cgi/access/logout">Sign out and use another account</a>
        </p>
      </div>
    );
  }
  return (
    <div className="setup">
      <h1>Can't reach the app</h1>
      <p className="muted">
        {error.status >= 500 && error.code !== 'offline'
          ? "The app is having trouble answering. This isn't your sign-in; try again in a moment."
          : 'You may be offline. It tries again when the connection is back.'}
      </p>
      <p>
        <button className="btn btn--small btn--primary" onClick={onRetry}>
          Try again
        </button>
      </p>
    </div>
  );
}
