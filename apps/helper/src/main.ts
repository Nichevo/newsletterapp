import { HELPER_VERSION, type AskJob, type HelperConfig, type HelperJob, type ModelRef, type NewsLook, type TrialResultInput } from '@newsletterapp/shared';
import { statSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { AppClient } from './app';
import { UPDATED_EXIT_CODE } from './constants';
import { configPath, loadConfig, type LocalConfig } from './config';
import { Embeddings } from './embed';
import { askLookups, lookupsText, summaryLookups, toSources, type Lookups } from './lookups';
import { holdReport, holdsSent, runFetchJob, setSkipSites, whenPassed } from './fetch';
import { log, pendingEvents, report, sentEvents } from './log';
import { siteOfUrl } from './sites';
import { marketsLook, runMarkets } from './markets';
import { newsLook, runNews } from './news';
import { runFollow } from './follow';
import { runReview } from './reviews';
import { runCatchUp } from './catchup';
import { runSuggestions } from './suggest';
import { findProvider, providersFrom, type Provider } from './providers';
import { currentLoad, powerMeter } from './system';
import { activityItem, asActivity, configureActivity } from './activity';
import {
  articleText,
  citeCandidates,
  countTerms,
  htmlLinks,
  KEY_SCHEMA,
  KEY_TERMS_SCHEMA,
  maxMarks,
  parseKeyReply,
  parseRefsReply,
  parseTermsReply,
  promptPieces,
  REFS_SCHEMA,
  refsPromptText,
  skipReason,
  splitArticle,
  toMarks,
} from './keysentences';
import { itemText, outputSchemaFor, parseOutput } from './text';
import { runBias } from './bias';
import { maxChars, updateLimits } from './limits';
import { configureGpuPause, gpuPause, pauseForApp, summaryClaimed, summaryFinished } from './gpupause';

// The PC helper: every minute it checks in with the app, answers any
// questions about highlighted text first, does any feed, website or
// full-article fetches the app has queued for the PC, then summarises a few
// waiting items with the first switched-on model (or the one the app names,
// when it splits the work) and posts the results. Between those rounds it
// checks for new highlight questions every few seconds, and between
// summaries too, so an answer doesn't wait behind a long batch. After the
// embeddings it writes a one-line note for each new item in a story, writes
// the weekly (and monthly) review (reviews.ts), and once a week it looks for
// feeds you might like (suggest.ts). Find a way to follow lookups (follow.ts)
// run near the start of a round, since someone is waiting. It only ever makes
// outbound requests.

const cfg = loadConfig();
configureActivity({ enabled: cfg.activityLog, keepDays: cfg.activityLogDays });
const app = new AppClient(cfg);
// A bot check passed in the window on the PC: the app fetches what was waiting from those sites.
whenPassed((sites) => {
  app
    .fetchPassed(sites)
    .then((r) => log(`bot check: ${r.requeued} waiting articles from ${sites.join(', ')} go back in the queue`))
    .catch((err: unknown) => log(`bot check: could not tell the app the window closed: ${err instanceof Error ? err.message : String(err)}`));
});
configureGpuPause({ ollamaUrl: cfg.ollamaUrl, release: (ids) => app.release(ids) });
const providers = providersFrom(cfg);
const embeddings = new Embeddings(cfg, app);
const once = process.argv.includes('--once');
const configMtime = () => {
  try {
    return statSync(configPath()).mtimeMs;
  } catch {
    return 0;
  }
};
const startedConfig = configMtime();
const supervisorPid = Number(process.env.HELPER_SUPERVISOR_PID) || null;

/**
 * Stops this worker when it would otherwise run on with stale settings: the
 * config file changed (e.g. a Brave key was added by re-running the installer),
 * so the supervisor starts it again with the new one; or the supervisor itself
 * is gone (Windows stops a scheduled task's own process but not its children),
 * so a leftover copy doesn't carry on beside the new one.
 */
function restartIfStale() {
  if (once) return;
  if (supervisorPid) {
    try {
      process.kill(supervisorPid, 0);
    } catch {
      log('supervisor is gone; this leftover copy is stopping');
      process.exit(0);
    }
  }
  if (configMtime() !== startedConfig) {
    log('config changed; restarting to pick it up');
    process.exit(UPDATED_EXIT_CODE);
  }
}

/** Logs a failure and sends it to the app's log (System status). */
const failed = (what: string, area = 'helper') => (err: unknown) => report('error', area, `${what} failed: ${err instanceof Error ? err.message : String(err)}`);

/** The models each provider said it has at the latest check-in ("provider/name"), and which providers answered. */
let installedNow = new Set<string>();
let listedNow = new Set<string>();
const modelKey = (m: { provider: string; name: string }) => `${m.provider}/${m.name}`;

/**
 * Ollama isn't ready to run anything: none of the switched-on models is there
 * (it is starting, updating, or a second copy with an empty model folder holds
 * its port, as after a Windows update restart on 2026-12-18), or it doesn't
 * answer at all. Model work waits for the next round instead of failing item
 * after item until the app pauses AI.
 */
function modelsNotReady(models: ModelRef[]): string | null {
  const usable = models.filter((m) => findProvider(providers, m));
  if (usable.length === 0) return null;
  // Only providers that listed their models (or Ollama, which always can when it is up) are judged.
  const judged = usable.filter((m) => listedNow.has(m.provider) || m.provider === 'ollama');
  if (judged.length < usable.length) return null;
  if (judged.some((m) => installedNow.has(modelKey(m)))) return null;
  const names = [...new Set(judged.map((m) => m.provider))].join(', ');
  return [...new Set(judged.map((m) => m.provider))].some((p) => !listedNow.has(p))
    ? `${names} is not answering`
    : `${names} has none of your switched-on models right now`;
}

/** A model call that failed because the model server isn't ready, not because of the item. */
const notReadyError = (error: string) =>
  /\bmodel\b[^\n]{0,80}\bnot found\b/i.test(error) || /^fetch failed\b|ECONNREFUSED|ECONNRESET|socket hang up/i.test(error);

/** Asks the provider again whether it has this model (a fresh look, after a failed call). */
async function stillHas(provider: Provider, name: string): Promise<boolean> {
  try {
    return (await provider.listModels()).some((m) => m.name === name);
  } catch {
    return false;
  }
}

async function heartbeat(): Promise<HelperConfig> {
  const models: { provider: string; name: string; sizeBytes?: number }[] = [];
  const providerErrors: { provider: string; error: string }[] = [];
  const listed = new Set<string>();
  for (const p of providers) {
    try {
      for (const m of await p.listModels()) models.push({ provider: p.name, ...m });
      listed.add(p.name);
    } catch (err) {
      providerErrors.push({ provider: p.name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  installedNow = new Set(models.map(modelKey));
  listedNow = listed;
  const report = holdReport();
  const events = pendingEvents();
  const config = await app.heartbeat({
    version: HELPER_VERSION,
    hostname: hostname(),
    models,
    providerErrors,
    load: await currentLoad(),
    webSearch: cfg.braveApiKey ? 'brave' : null,
    embedStore: embeddings.model ? embeddings.store : null,
    embedCount: embeddings.count,
    gpuPause: pauseForApp(),
    news: withMarkets(newsLook()),
    ...report,
    events,
  });
  holdsSent(report.holds);
  sentEvents(events);
  setSkipSites(config.skipSites);
  return config;
}

/** MarketMonitor's file is mentioned beside Newsdesk's last answer. */
const withMarkets = (look: NewsLook | null) => look && { ...look, markets: marketsLook() };

function userMessage(job: Pick<HelperJob, 'sourceName' | 'fromName' | 'subject' | 'html' | 'text'>, c: LocalConfig): string {
  return [
    `Sender: ${job.sourceName ?? job.fromName ?? 'unknown'}`,
    `Subject: ${job.subject}`,
    '',
    itemText(job.html, job.text, maxChars(c.maxChars)),
  ].join('\n');
}

class RunError extends Error {
  constructor(
    message: string,
    public seconds: number,
    public watts: number | undefined,
  ) {
    super(message);
  }
}

/** Runs one item, timing it and measuring the GPU's draw; a failure still reports the time it took. */
async function run(provider: Provider, model: string, prompt: string, user: string, schema?: object) {
  const { reply, seconds, watts } = await runText(provider, model, prompt, user, true, schema);
  try {
    return { output: parseOutput(reply), seconds, watts };
  } catch (err) {
    throw new RunError(err instanceof Error ? err.message : String(err), seconds, watts);
  }
}

/** One model call, timed and metered; `json` asks for the summary JSON, otherwise plain text. */
async function runText(provider: Provider, model: string, prompt: string, user: string, json: boolean, schema?: object) {
  const started = performance.now();
  const meter = powerMeter();
  try {
    const reply = await provider.complete(model, prompt, user, { json, ...(schema ? { schema } : {}) });
    return { reply, seconds: (performance.now() - started) / 1000, watts: meter.stop() };
  } catch (err) {
    throw new RunError(err instanceof Error ? err.message : String(err), (performance.now() - started) / 1000, meter.stop());
  }
}

// ---------- Questions about highlighted text ----------

/** The model list from the latest check-in, so asks between rounds know which model to use. */
let currentModels: ModelRef[] = [];
let askPollSeconds = 10;
let lastPeek = 0;

function askMessage(job: AskJob, c: LocalConfig, lookups: Lookups): string {
  const found = lookupsText(lookups.found);
  return [
    `Sender: ${job.sourceName ?? job.fromName ?? 'unknown'}`,
    `Subject: ${job.subject}`,
    '',
    'Article:',
    itemText(job.html, job.text, maxChars(c.maxChars)),
    '',
    `Highlighted passage: "${job.quote}"`,
    ...(job.question ? [`Question: ${job.question}`] : []),
    ...(found
      ? [
          '',
          'Looked up for you (Wikipedia, linked pages and web search; may be incomplete or out of date). Prefer this over your own memory for facts, and link the pages you use as [title](url):',
          found,
        ]
      : []),
  ].join('\n');
}

const NO_LOOKUPS: Lookups = { found: [], searches: 0, missing: [] };
/** Lookups for one question never hold the queue up longer than this; the model answers without them. */
const LOOKUP_LIMIT_MS = 3 * 60_000;
const lookupFailed = (err: unknown): Lookups => ({
  ...NO_LOOKUPS,
  missing: [`lookups (${err instanceof Error ? err.message : String(err)})`],
});
function withinTime<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p.finally(() => clearTimeout(timer)),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took over ${Math.round(ms / 60_000)} minutes`)), ms);
    }),
  ]);
}

/** Extra instructions for a summary that comes with web search results. */
const SEARCH_RULES = `

You also get web search results for this issue's headline. Add two more fields to the JSON:
"background": one sentence of context the issue assumes the reader knows, from the search results; empty if nothing useful
"coverage": up to 3 {"title", "url"} from the search results that report the same story elsewhere; [] if none
Only use URLs that appear in the search results.`;

const stripThinking = (s: string) => s.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

/** Answers waiting highlight asks with the first switched-on model. Never throws. */
function answerAsks(models: ModelRef[] = currentModels): Promise<void> {
  return asActivity('ask', () => answerAsksNow(models));
}

async function answerAsksNow(models: ModelRef[]): Promise<void> {
  const model = (models.length ? models : currentModels).find((m) => findProvider(providers, m));
  if (!model) return;
  try {
    for (let round = 0; round < 5; round++) {
      const { jobs } = await app.askClaim(2);
      if (jobs.length === 0) return;
      for (const job of jobs) {
        const ref = job.model && findProvider(providers, job.model) ? job.model : model;
        const provider = findProvider(providers, ref)!;
        const base = { askId: job.askId, provider: ref.provider, model: ref.name };
        doing(`question "${job.quote.slice(0, 50)}"`);
        activityItem({ itemId: job.itemId, title: job.subject, source: job.sourceName ?? job.fromName });
        log(`question "${job.quote.slice(0, 50)}": ${job.lookups && job.lookups !== 'none' ? `looking up (${job.lookups}) first` : 'no lookups'}`);
        const lookups =
          job.lookups && job.lookups !== 'none' ? await withinTime(askLookups(job, cfg), LOOKUP_LIMIT_MS, 'lookups').catch(lookupFailed) : NO_LOOKUPS;
        if (lookups.missing.length) log(`couldn't use ${lookups.missing.join('; ')}`);
        const extra = {
          searches: lookups.searches,
          sources: toSources(lookups.found),
          lookupNote: lookups.missing.length ? `Couldn't use ${lookups.missing.join('; ')}` : undefined,
        };
        if (lookups.found.length) log(`looked up ${lookups.found.length} page(s) for "${job.quote.slice(0, 40)}"`);
        try {
          const { reply, seconds, watts } = await runText(provider, ref.name, job.prompt, askMessage(job, cfg, lookups), false);
          const answer = stripThinking(reply);
          await app.askResult({
            ...base,
            ...extra,
            ok: answer.length > 0,
            seconds,
            watts,
            answer,
            error: answer ? undefined : 'The model returned an empty answer',
          });
          log(`answered "${job.quote.slice(0, 50)}" with ${ref.name} in ${seconds.toFixed(1)}s`);
        } catch (err) {
          const { error, seconds, watts } = failure(err);
          log(`ask failed "${job.quote.slice(0, 50)}" with ${ref.name}: ${error}`);
          await app.askResult({ ...base, searches: lookups.searches, ok: false, seconds, watts, error });
        }
      }
    }
  } catch (err) {
    failed('highlight asks')(err);
  }
}

/** A quick, cheap check for new asks (at most every few seconds), answering any that are waiting. */
async function checkAsks(): Promise<void> {
  if (Date.now() - lastPeek < askPollSeconds * 1000 || Date.now() < appBackoffUntil) return;
  lastPeek = Date.now();
  // Questions wait while another program has the GPU, or while the models aren't there.
  if (gpuPause() || modelsNotReady(currentModels)) return;
  try {
    const { waiting } = await app.askPeek();
    appFailures = 0;
    if (waiting > 0) await answerAsks();
  } catch (err) {
    appTrouble();
    failed('ask check')(err);
  }
}

/** The app not answering: checks slow down (20 s, 40 s ... up to 10 minutes) until it answers again. */
let appFailures = 0;
let appBackoffUntil = 0;
const appBackoffMs = () => (appFailures ? Math.min(10_000 * 2 ** appFailures, 600_000) : 0);
function appTrouble() {
  appFailures = Math.min(appFailures + 1, 10);
  appBackoffUntil = Date.now() + appBackoffMs();
}

const failure = (err: unknown) => ({
  error: err instanceof Error ? err.message : String(err),
  seconds: err instanceof RunError ? err.seconds : 0,
  watts: err instanceof RunError ? err.watts : undefined,
});

const until = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

async function summariseQueue(config: HelperConfig) {
  if (config.paused) return log('AI is paused in the app; not taking work');
  if (config.limited) return log(`usage limit: ${config.limited.message}; back at ${until(config.limited.until)}`);
  const first = config.models.find((m) => findProvider(providers, m));
  if (!first) return log('No switched-on model is available on this PC');

  const { jobs } = await app.claim(config.batchSize);
  // Handed straight back if the worker stops for a GPU pause mid-batch.
  summaryClaimed(jobs.map((j) => j.itemId));
  for (const [i, job] of jobs.entries()) {
    // A question asked while this batch runs goes first.
    if (i > 0) await checkAsks();
    // When the app splits the work between models it names one per job; otherwise use the first.
    doing(`summarising "${job.subject.slice(0, 60)}"`);
    activityItem({ itemId: job.itemId, title: job.subject, source: job.sourceName ?? job.fromName });
    const model = job.model && findProvider(providers, job.model) ? job.model : first;
    const provider = findProvider(providers, model)!;
    const base = { itemId: job.itemId, provider: model.provider, model: model.name, promptId: job.promptId, promptVersion: job.promptVersion };
    let res: Awaited<ReturnType<typeof app.result>>;
    const lookups = job.search ? await withinTime(summaryLookups(job, cfg), LOOKUP_LIMIT_MS, 'lookups').catch(() => NO_LOOKUPS) : NO_LOOKUPS;
    const searchText = lookupsText(lookups.found);
    try {
      const { output, seconds, watts } = await run(
        provider,
        model.name,
        searchText ? job.prompt + SEARCH_RULES : job.prompt,
        searchText ? `${userMessage(job, cfg)}\n\nWeb search results for the headline:\n${searchText}` : userMessage(job, cfg),
        // News or information, and the lean and establishment hint, when the prompt asks for them.
        outputSchemaFor(job),
      );
      // Background and other coverage only come from search results, and only links that were in them.
      if (!searchText) {
        delete output.background;
        delete output.coverage;
      } else if (output.coverage) {
        const urls = new Set(lookups.found.map((f) => f.url));
        output.coverage = output.coverage.filter((c) => c && urls.has(c.url));
      }
      res = await app.result({ ...base, ok: true, seconds, watts, output, searches: lookups.searches });
      log(`summarised "${job.subject.slice(0, 60)}" with ${model.name} in ${seconds.toFixed(1)}s${watts ? ` at ${Math.round(watts)} W` : ''}`);
    } catch (err) {
      const { error, seconds, watts } = failure(err);
      if (notReadyError(error) && !(await stillHas(provider, model.name))) {
        // Not the item's fault: hand this one and the rest back, and don't count it towards the app's pause.
        const rest = jobs.slice(i).map((j) => j.itemId);
        await app.release(rest).catch(failed('release'));
        rest.forEach(summaryFinished);
        report('warn', 'ai', `${model.provider} isn't ready (${error.slice(0, 120)}); summaries wait for the next round`);
        break;
      }
      report('error', 'ai', `AI summary failed for "${job.subject.slice(0, 60)}" with ${model.name}: ${error}`);
      res = await app.result({ ...base, ok: false, seconds, watts, error, searches: lookups.searches });
      if (res.paused) log('The app paused AI after repeated failures');
    }
    summaryFinished(job.itemId);
    if (res.paused) break;
    if (res.limited) {
      // Hand the rest of the batch straight back rather than letting it time out.
      const rest = jobs.slice(i + 1).map((j) => j.itemId);
      if (rest.length) await app.release(rest).catch(failed('release'));
      rest.forEach(summaryFinished);
      log(`usage limit reached: ${res.limited.message}; back at ${until(res.limited.until)}`);
      break;
    }
  }
}

/** Story notes: one short call per new item in a story, saying what it adds. A few per round. */
async function storyNotes(config: HelperConfig) {
  if (!config.storyWaiting || config.paused || config.limited) return;
  const model = config.models.find((m) => findProvider(providers, m));
  if (!model) return;
  const provider = findProvider(providers, model)!;
  for (let round = 0; round < 4; round++) {
    const { jobs } = await app.storyClaim(3);
    if (jobs.length === 0) return;
    for (const job of jobs) {
      await checkAsks();
      doing(`story note for ${job.itemId}`);
      activityItem({ itemId: job.itemId });
      const base = { itemId: job.itemId, provider: model.provider, model: model.name };
      try {
        const { reply, seconds, watts } = await runText(provider, model.name, job.prompt, job.text, false);
        const output = parseStoryNote(reply);
        await app.storyResult({ ...base, ok: Boolean(output.new), seconds, watts, output, error: output.new ? undefined : 'No "new" line in the reply' });
        log(`story note with ${model.name} in ${seconds.toFixed(1)}s: ${String(output.new ?? '').slice(0, 80)}`);
      } catch (err) {
        const { error, seconds, watts } = failure(err);
        log(`story note failed with ${model.name}: ${error}`);
        await app.storyResult({ ...base, ok: false, seconds, watts, error });
      }
    }
  }
}

/**
 * Key sentences: a couple of long articles per round, after the summaries and
 * story notes. The model gets numbered sentences and answers with numbers and
 * kinds; long articles go in pieces.
 */
async function keySentences(config: HelperConfig) {
  if (!config.keyWaiting || config.paused || config.limited) return;
  const fallback = config.models.find((m) => findProvider(providers, m));
  if (!fallback) return;
  for (let round = 0; round < 3; round++) {
    const { jobs } = await app.keyClaim(2);
    if (jobs.length === 0) return;
    for (const job of jobs) {
      await checkAsks();
      const model = job.model && findProvider(providers, job.model) ? job.model : fallback;
      const provider = findProvider(providers, model)!;
      const base = { itemId: job.itemId, provider: model.provider, model: model.name };
      const title = job.subject.slice(0, 60);
      doing(`key sentences for "${title}"`);
      activityItem({ itemId: job.itemId, title: job.subject, source: job.sourceName });
      const split = splitArticle(articleText(job));
      const skipped = skipReason(job, split);
      if (skipped) {
        log(`key sentences for "${title}": skipped (${skipped}, ${split.words} words)`);
        await app.keyResult({ ...base, ok: true, seconds: 0, skipped, sentences: split.sentences.length, words: split.words });
        continue;
      }
      const max = maxMarks(split.sentences.length, job.maxShare);
      const pieces = promptPieces(split, maxChars(cfg.maxChars));
      const valid = new Set(split.sentences.map((s) => s.n));
      let seconds = 0;
      let watts: number | undefined;
      try {
        const picks: { n: number; kind: (typeof job.kinds)[number] }[] = [];
        const named: ReturnType<typeof parseTermsReply> = [];
        for (const [i, piece] of pieces.entries()) {
          if (pieces.length > 1) doing(`key sentences for "${title}", part ${i + 1} of ${pieces.length}`);
          // Each piece gets its share of the total, by size.
          const share = Math.max(2, Math.round((max * piece.length) / Math.max(1, pieces.reduce((a, p) => a + p.length, 0))));
          const user = [`Title: ${job.subject}`, `From: ${job.sourceName ?? 'unknown'}`, '', piece].join('\n');
          const started = performance.now();
          const meter = powerMeter();
          let reply: string;
          try {
            reply = await provider.complete(model.name, job.prompt.replace('{max}', String(share)), user, {
              json: true,
              schema: job.index ? KEY_TERMS_SCHEMA : KEY_SCHEMA,
            });
          } finally {
            seconds += (performance.now() - started) / 1000;
            const w = meter.stop();
            if (w) watts = Math.max(watts ?? 0, w);
          }
          picks.push(...parseKeyReply(reply, valid, job.kinds).slice(0, share));
          if (job.index) named.push(...parseTermsReply(reply));
        }
        const marks = toMarks(split, picks.slice(0, max));
        const terms = job.index ? countTerms(split.text, named) : [];
        await app.keyResult({
          ...base,
          ok: true,
          seconds,
          watts,
          marks,
          terms,
          sentences: split.sentences.length,
          words: split.words,
          ...(marks.length ? {} : { skipped: 'empty' as const }),
        });
        log(`key sentences for "${title}" with ${model.name} in ${seconds.toFixed(1)}s: ${marks.length} of ${split.sentences.length} sentences`);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        log(`key sentences failed for "${title}" with ${model.name}: ${error}`);
        await app.keyResult({ ...base, ok: false, seconds, watts, error });
      }
    }
  }
}

/** Studies and source links for every summarised article: one short model call, only on sentences that might cite something. */
async function studiesAndLinks(config: HelperConfig) {
  if (!config.refsWaiting || config.paused || config.limited) return;
  const fallback = config.models.find((m) => findProvider(providers, m));
  if (!fallback) return;
  for (let round = 0; round < 3; round++) {
    const { jobs } = await app.refsClaim(3);
    if (jobs.length === 0) return;
    for (const job of jobs) {
      await checkAsks();
      const model = job.model && findProvider(providers, job.model) ? job.model : fallback;
      const provider = findProvider(providers, model)!;
      const base = { itemId: job.itemId, provider: model.provider, model: model.name };
      const title = job.subject.slice(0, 60);
      const split = splitArticle(articleText(job));
      const links = htmlLinks(job.html);
      const cands = citeCandidates(split);
      let seconds = 0;
      let watts: number | undefined;
      try {
        let studies: ReturnType<typeof parseRefsReply> = [];
        if (cands.length) {
          doing(`studies in "${title}"`);
          activityItem({ itemId: job.itemId, title: job.subject, source: job.sourceName });
          const user = [`Title: ${job.subject}`, `From: ${job.sourceName ?? 'unknown'}`, '', refsPromptText(cands).slice(0, maxChars(cfg.maxChars))].join('\n');
          const started = performance.now();
          const meter = powerMeter();
          let reply: string;
          try {
            reply = await provider.complete(model.name, job.prompt, user, { json: true, schema: REFS_SCHEMA });
          } finally {
            seconds += (performance.now() - started) / 1000;
            watts = meter.stop() ?? undefined;
          }
          studies = parseRefsReply(reply, split, new Set(cands.map((s) => s.n)), links);
        }
        await app.refsResult({ ...base, ok: true, seconds, watts, studies, links });
        log(`studies in "${title}"${cands.length ? ` with ${model.name} in ${seconds.toFixed(1)}s` : ''}: ${studies.length} studies, ${links.length} links`);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        log(`studies failed for "${title}" with ${model.name}: ${error}`);
        await app.refsResult({ ...base, ok: false, seconds, watts, error });
      }
    }
  }
}

/** The note's JSON from a plain-text reply (some models wrap it in prose or code fences). */
function parseStoryNote(reply: string): { new?: string; title?: string; so_far?: string } {
  const cleaned = stripThinking(reply).replace(/```(?:json)?/gi, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The model did not return JSON');
  const v = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : undefined);
  return { new: str(v.new), title: str(v.title), so_far: str(v.so_far) };
}

/** Feeds and websites Cloudflare can't fetch, website watches and full articles. A few rounds per minute at most. */
async function fetchQueue(config: HelperConfig) {
  if (!config.fetchWaiting) return;
  for (let round = 0; round < 4; round++) {
    const { jobs } = await app.fetchClaim(5);
    if (jobs.length === 0) return;
    for (const job of jobs) {
      // A question waiting shouldn't sit behind a run of slow web pages.
      await checkAsks();
      doing(`fetching ${job.kind} ${job.url.slice(0, 80)}`);
      const result = await runFetchJob(job, cfg);
      const res = await app.fetchResult(result);
      if (result.later) {
        log(`${job.kind} ${job.url.slice(0, 80)}: ${result.error ?? 'waiting'} (until ${new Date(result.later).toLocaleTimeString()} at the latest)`);
        continue;
      }
      const line = `${job.kind} ${job.url.slice(0, 80)}: ${result.ok ? (job.kind === 'article' ? 'article saved' : `${res.added ?? 0} new`) : result.error}`;
      // Feed and page failures are logged by the app against their source; articles are logged here.
      // An article the PC never asked for (site left alone or resting) isn't a problem of its own:
      // the site already shows under "Sites turning your PC away" or is left alone on purpose.
      if (!result.ok && job.kind === 'article' && !result.held) report('warn', 'article', line, { site: siteOfUrl(job.url), sourceId: job.sourceId ?? null });
      else log(line);
    }
  }
}

/** Test mode: every chosen model on every chosen item, results side by side in the app. */
async function runTrial(trialId: string) {
  const trial = await app.trial(trialId);
  log(`test run ${trialId}: ${trial.items.length} items x ${trial.models.length} models`);
  for (const ref of trial.models as ModelRef[]) {
    const provider = findProvider(providers, ref);
    const results: TrialResultInput[] = [];
    for (const item of trial.items) {
      doing(`test run: ${ref.name} on ${item.itemId}`);
      activityItem({ itemId: item.itemId, title: item.subject, source: item.sourceName ?? item.fromName });
      if (!provider) {
        results.push({ itemId: item.itemId, provider: ref.provider, model: ref.name, seconds: 0, error: `${ref.provider} is not set up on this PC` });
        continue;
      }
      try {
        const { output, seconds, watts } = await run(provider, ref.name, item.prompt, userMessage(item, cfg));
        results.push({ itemId: item.itemId, provider: ref.provider, model: ref.name, seconds, watts, output });
      } catch (err) {
        results.push({ itemId: item.itemId, provider: ref.provider, model: ref.name, ...failure(err) });
      }
    }
    await app.trialResults(trialId, results);
  }
  await app.trialDone(trialId);
}

/** Replaces this file with the version the app ships; the supervisor in entry.ts then restarts it. */
async function selfUpdate(version: string) {
  log(`updating helper ${HELPER_VERSION} -> ${version}`);
  const code = await app.download('/helper/newsletter-helper.mjs');
  if (!code.includes('Newsletter app PC helper')) throw new Error('downloaded file does not look like the helper');
  const self = fileURLToPath(import.meta.url);
  writeFileSync(self, code);
  process.exit(UPDATED_EXIT_CODE);
}

/** What the helper is doing right now, for the watchdog's log line. */
let step = 'starting';
let stepSince = Date.now();
const doing = (what: string) => {
  step = what;
  stepSince = Date.now();
};
/** No single step should take this long; past it the worker restarts (the supervisor starts it again). */
const STUCK_MS = 12 * 60_000;
if (!once) {
  setInterval(() => {
    if (Date.now() - stepSince < STUCK_MS) return;
    report('error', 'helper', `stuck for ${Math.round((Date.now() - stepSince) / 60_000)} min on: ${step}; restarting`);
    process.exit(1);
  }, 60_000).unref();
}

async function tick(): Promise<number> {
  restartIfStale();
  doing('checking in with the app');
  const config = await heartbeat();
  if (config.latestHelperVersion && config.latestHelperVersion !== HELPER_VERSION && !once) {
    await selfUpdate(config.latestHelperVersion).catch((err: unknown) => log('update failed, carrying on:', err));
  }
  currentModels = config.models;
  askPollSeconds = config.askPollSeconds ?? askPollSeconds;
  updateLimits(config);
  // News from Newsdesk on this PC: a quick question every 15 minutes, no model and no GPU.
  doing('asking Newsdesk for news');
  await runNews(config, app, cfg);
  await runMarkets(config, app, cfg);
  // Another program on the PC (Forge) has asked for the GPU: fetch feeds and pages, and nothing else.
  const held = gpuPause();
  if (held) {
    log(`GPU paused by ${held.by}${held.reason ? ` (${held.reason})` : ''}${held.until ? ` until ${until(held.until)}` : ''}; fetching only`);
    doing('fetching feeds and pages (GPU paused)');
    await fetchQueue(config).catch(failed('fetch jobs'));
    doing('waiting for the next round');
    return config.pollSeconds;
  }
  // The models aren't there (Ollama starting, updating or answering from an empty model folder):
  // fetch, and leave the model work for a round when they are, rather than fail every item.
  const notReady = modelsNotReady(config.models);
  if (notReady) {
    report('warn', 'ai', `${notReady}; AI work waits until they're back (fetching only)`);
    doing('fetching feeds and pages (models not ready)');
    await fetchQueue(config).catch(failed('fetch jobs'));
    doing('waiting for the next round');
    return config.pollSeconds;
  }
  // Questions about highlights come first: someone is waiting for those.
  doing('answering questions');
  if (config.asksWaiting && !config.paused) await answerAsks(config.models);
  lastPeek = Date.now();
  doing('test run');
  if (config.trialId) await asActivity('test_run', () => runTrial(config.trialId!));
  // Find a way to follow: someone is waiting for this one too.
  await asActivity('follow', () => runFollow(config, app, cfg, providers, doing)).catch(failed('find a way to follow'));
  // Fetch problems must not hold up the summaries.
  doing('fetching feeds and pages');
  await fetchQueue(config).catch(failed('fetch jobs'));
  if (gpuPause()) return config.pollSeconds;
  doing('summarising');
  await asActivity('summary', () => summariseQueue(config));
  // Embeddings after summaries, since they're made from the summary.
  if (gpuPause()) return config.pollSeconds;
  doing('embedding items');
  await embeddings.run(config, checkAsks).catch(failed('embeddings'));
  // Story notes after embeddings, since items join stories once they're embedded.
  if (gpuPause()) return config.pollSeconds;
  doing('story notes');
  await asActivity('story_note', () => storyNotes(config)).catch(failed('story notes'));
  // Morning catch-up next, since you may be waiting on it: themes from the embeddings, then one model call to name them.
  if (gpuPause()) return config.pollSeconds;
  doing('morning catch-up');
  await asActivity('catch_up', () => runCatchUp(config, app, providers, embeddings, doing)).catch(failed('catch-up'));
  // Key sentences after the summaries: they're only for articles already summarised.
  if (gpuPause()) return config.pollSeconds;
  doing('key sentences');
  await asActivity('key_sentences', () => keySentences(config)).catch(failed('key sentences'));
  await asActivity('studies', () => studiesAndLinks(config)).catch(failed('studies'));
  // Lean and establishment ratings for sources: a few short model calls, only when some are waiting.
  if (gpuPause()) return config.pollSeconds;
  doing('rating sources');
  await runBias(config, app, providers, doing, checkAsks).catch(failed('source ratings'));
  // Weekly and monthly reviews: a few model calls and web searches, once a week.
  if (gpuPause()) return config.pollSeconds;
  doing('reviews');
  await asActivity('review', () => runReview(config, app, cfg, providers, doing)).catch(failed('review'));
  // Feed suggestions last: weekly, and the least urgent.
  if (gpuPause()) return config.pollSeconds;
  doing('feed suggestions');
  await asActivity('suggest', () => runSuggestions(config, app, cfg, embeddings, checkAsks)).catch(failed('feed suggestions'));
  doing('waiting for the next round');
  return config.pollSeconds;
}

async function main() {
  log(`helper ${HELPER_VERSION} starting, app ${cfg.appUrl}, providers: ${providers.map((p) => p.name).join(', ')}`);
  report('info', 'helper', `helper ${HELPER_VERSION} started on ${hostname()}, providers: ${providers.map((p) => p.name).join(', ')}`);
  for (;;) {
    let wait = 60;
    try {
      wait = await tick();
      appFailures = 0;
      appBackoffUntil = 0;
    } catch (err) {
      failed('round')(err);
      if (once) process.exitCode = 1;
      // The app (or the connection to it) is in trouble: wait longer each time, up to 10 minutes.
      appTrouble();
      wait = Math.max(wait, Math.round(appBackoffMs() / 1000));
    }
    if (once) return;
    // Wait for the next round, checking for highlight asks every few seconds meanwhile.
    // When a GPU pause ends, the next round starts straight away.
    const nextRound = Date.now() + wait * 1000;
    const wasHeld = Boolean(gpuPause());
    while (Date.now() < nextRound) {
      await new Promise((r) => setTimeout(r, Math.min(askPollSeconds * 1000, Math.max(nextRound - Date.now(), 0))));
      if (wasHeld && !gpuPause()) {
        log('GPU pause over; back to work');
        break;
      }
      if (Date.now() < nextRound - 1000) await checkAsks();
    }
  }
}

void main();
