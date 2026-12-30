import type {
  AiLimitHit,
  AskJob,
  AskResultInput,
  EmbedJob,
  EmbedResult,
  LikelyState,
  LinkJob,
  LinkResult,
  SuggestCheckResult,
  SuggestRun,
  FetchJob,
  FollowJob,
  FollowResult,
  FetchJobResult,
  HelperConfig,
  HelperHeartbeat,
  HelperJob,
  HelperResult,
  KeyJob,
  KeyResult, RefJob, RefResult,
  MarketsPage,
  NewsDelivery,
  ReviewJob,
  CatchUpJob,
  CatchUpResult,
  ReviewResult,
  StoryJob,
  StoryResult,
  TrialJob,
  TrialResultInput,
} from '@newsletterapp/shared';
import type { BiasSourceJob, BiasSourceResult } from '@newsletterapp/shared';
import type { LocalConfig } from './config';
import { Agent, fetch as keptFetch } from 'undici';

/**
 * One kept-open connection to the app. Node's own fetch closes an idle
 * connection after about 4 seconds, so the question check every 10 seconds
 * opened a new encrypted connection each time (about 6,000 handshakes a day).
 * Kept open for two minutes, the checks, check-ins and results share it.
 */
const appAgent = new Agent({ keepAliveTimeout: 120_000, keepAliveMaxTimeout: 600_000, connections: 4 });

/** Talks to the app through Cloudflare Access with the helper's service token. Outbound only. */
export class AppClient {
  constructor(private cfg: LocalConfig) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await keptFetch(`${this.cfg.appUrl}${path}`, {
      dispatcher: appAgent,
      method,
      headers: {
        'CF-Access-Client-Id': this.cfg.clientId,
        'CF-Access-Client-Secret': this.cfg.clientSecret,
        // Local testing against `wrangler dev` with DEV_BYPASS_AUTH.
        ...(process.env.HELPER_DEV === '1' ? { 'X-Dev-Helper': '1' } : {}),
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual', // an Access login redirect means the token was refused
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status >= 300 && res.status < 400) throw new Error('Cloudflare Access refused the service token (check the Service Auth policy)');
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text().catch(() => '')}`.slice(0, 300));
    return (await res.json()) as T;
  }

  heartbeat = (hb: HelperHeartbeat) => this.call<HelperConfig>('POST', '/api/helper/heartbeat', hb);
  claim = (max: number) => this.call<{ jobs: HelperJob[]; paused?: boolean; limited?: AiLimitHit }>('POST', '/api/helper/claim', { max });
  result = (r: HelperResult) => this.call<{ ok: boolean; paused: boolean; limited?: AiLimitHit | null }>('POST', '/api/helper/result', r);
  biasClaim = (max: number) => this.call<{ jobs: BiasSourceJob[] }>('POST', '/api/helper/bias/claim', { max });
  biasResult = (r: BiasSourceResult) => this.call<{ ok: boolean }>('POST', '/api/helper/bias/result', r);
  release = (itemIds: string[]) => this.call<{ released: number }>('POST', '/api/helper/release', { itemIds });
  trial = (id: string) => this.call<TrialJob>('GET', `/api/helper/trials/${id}`);
  trialResults = (id: string, results: TrialResultInput[]) => this.call('POST', `/api/helper/trials/${id}/results`, results);
  trialDone = (id: string) => this.call('POST', `/api/helper/trials/${id}/done`, {});
  askPeek = () => this.call<{ waiting: number }>('POST', '/api/helper/asks/peek', {});
  askClaim = (max: number) => this.call<{ jobs: AskJob[]; paused?: boolean }>('POST', '/api/helper/asks/claim', { max });
  askResult = (r: AskResultInput) => this.call<{ ok: boolean }>('POST', '/api/helper/asks/result', r);
  fetchClaim = (max: number) => this.call<{ jobs: FetchJob[] }>('POST', '/api/helper/fetch/claim', { max });
  embedClaim = (max: number) => this.call<{ jobs: EmbedJob[] }>('POST', '/api/helper/embed/claim', { max });
  embedResult = (results: EmbedResult[]) => this.call<{ ok: boolean }>('POST', '/api/helper/embed/result', { results });
  storyClaim = (max: number) => this.call<{ jobs: StoryJob[] }>('POST', '/api/helper/story/claim', { max });
  storyResult = (r: StoryResult) => this.call<{ ok: boolean }>('POST', '/api/helper/story/result', r);
  keyClaim = (max: number) => this.call<{ jobs: KeyJob[] }>('POST', '/api/helper/key/claim', { max });
  keyResult = (r: KeyResult) => this.call<{ ok: boolean; status: string }>('POST', '/api/helper/key/result', r);
  refsClaim = (max: number) => this.call<{ jobs: RefJob[] }>('POST', '/api/helper/refs/claim', { max });
  refsResult = (r: RefResult) => this.call<{ ok: boolean; status: string; studies: number }>('POST', '/api/helper/refs/result', r);
  likelyState = () => this.call<LikelyState>('GET', '/api/helper/likely');
  likelySave = (set: string[], unset: string[], flag: 1 | -1 = 1) => this.call<{ ok: boolean; refused?: string[] }>('POST', '/api/helper/likely', { set, unset, flag });
  linksClaim = (max: number) => this.call<{ jobs: LinkJob[] }>('POST', '/api/helper/suggest/links/claim', { max });
  linksResult = (results: LinkResult[]) => this.call<{ ok: boolean }>('POST', '/api/helper/suggest/links/result', { results });
  suggestStart = () => this.call<SuggestRun>('POST', '/api/helper/suggest/start', {});
  suggestResult = (results: SuggestCheckResult[], done: boolean) =>
    this.call<{ ok: boolean }>('POST', '/api/helper/suggest/result', { results, done });
  reviewClaim = () => this.call<{ job: ReviewJob | null }>('POST', '/api/helper/review/claim', {});
  reviewResult = (r: ReviewResult) => this.call<{ ok: boolean }>('POST', '/api/helper/review/result', r);
  catchUpClaim = () => this.call<{ job: CatchUpJob | null }>('POST', '/api/helper/catchup/claim', {});
  catchUpResult = (r: CatchUpResult) => this.call<{ ok: boolean }>('POST', '/api/helper/catchup/result', r);
  followClaim = () => this.call<{ job: FollowJob | null; paused?: boolean }>('POST', '/api/helper/follow/claim', {});
  followResult = (r: FollowResult) => this.call<{ ok: boolean }>('POST', '/api/helper/follow/result', r);
  /** MarketMonitor's page for the Economy part of the News tab. */
  markets = (page: MarketsPage) => this.call<{ ok: boolean; already?: boolean }>('POST', '/api/helper/markets', { version: 1, ...page });
  news = (d: NewsDelivery) => this.call<{ ok: boolean; already?: boolean }>('POST', '/api/helper/news', d);
  fetchPassed = (sites: string[]) => this.call<{ ok: boolean; requeued: number }>('POST', '/api/helper/fetch/passed', { sites });
  fetchResult = (r: FetchJobResult) => this.call<{ ok: boolean; added?: number }>('POST', '/api/helper/fetch/result', r);

  /** Downloads a file the web app serves (used for self-update). */
  async download(path: string): Promise<string> {
    const res = await keptFetch(`${this.cfg.appUrl}${path}`, {
      dispatcher: appAgent,
      headers: { 'CF-Access-Client-Id': this.cfg.clientId, 'CF-Access-Client-Secret': this.cfg.clientSecret },
      redirect: 'manual',
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`download ${path} -> ${res.status}`);
    return res.text();
  }
}
