import { adoptSwipeDistances } from './prefs';
import { NO_PROBLEMS, NO_SECURITY, NO_STATUS, type Counts, type Me } from '@newsletterapp/shared';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ApiError, SIGNIN_NEEDED, api, signInAgain } from './api';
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
import { InboxPage } from './pages/Inbox';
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

  useEffect(() => {
    api
      .me()
      .then((m) => {
        // Swipe distances saved with the account win over whatever this browser kept (or lost).
        adoptSwipeDistances(m.swipe);
        setMe(m);
        setKeysShown(m.keySentencesOn);
        refreshCounts();
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError) setAuthError(err);
      });
  }, [refreshCounts]);

  // Not on opening an article: the reader shows no counts, and the inbox refreshes them on the way back.
  useEffect(() => {
    if (me && !location.pathname.startsWith('/item/')) refreshCounts();
  }, [location.pathname, me, refreshCounts]);

  if (authError) return <SetupNotice error={authError} />;
  if (!me) return <div className="spinner">Loading…</div>;

  const isReader = location.pathname.startsWith('/item/');

  return (
    <div className="app">
      {signinNeeded && (
        <div className="signin-bar" role="alert">
          <span>Your sign-in on this device has run out, so articles can't load.</span>
          <button className="btn btn--small btn--primary" onClick={signInAgain}>
            Sign in again
          </button>
        </div>
      )}
      <Routes>
        <Route path="/" element={<InboxPage key="inbox" mode="inbox" me={me} counts={counts} onChanged={refreshCounts} />} />
        <Route path="/review" element={<ReviewPage on={me.reviewsOn} />} />
        <Route path="/review/day" element={<CatchUpRoute />} />
        <Route path="/review/day/:id/:themeId" element={<CatchUpThemePage />} />
        <Route path="/review/:id" element={<ReviewPage on={me.reviewsOn} />} />
        <Route path="/digest" element={<Navigate to="/review" replace />} />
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
      {!isReader && <TabBar pendingSenders={counts.pendingSenders} showReview={me.reviewsOn} />}
    </div>
  );
}

function SetupNotice({ error }: { error: ApiError }) {
  if (error.status === 503) {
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
  return (
    <div className="setup">
      <h1>Can't sign you in</h1>
      <p className="muted">{error.message}</p>
      <p>
        <button className="btn btn--small btn--primary" onClick={signInAgain}>
          Sign in again
        </button>{' '}
        <a href="/">Try again</a>
      </p>
    </div>
  );
}
