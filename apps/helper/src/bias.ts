import type { BiasSourceJob, HelperConfig } from '@newsletterapp/shared';
import type { AppClient } from './app';
import { activityItem, asActivity } from './activity';
import { log } from './log';
import { findProvider, type Provider } from './providers';
import { powerMeter } from './system';

// Lean and establishment ratings for sources (the app's bias.ts): one short model
// call per source, from its name and its recent headlines and summaries. Only runs
// when the app says some are waiting, after the other work of the round.

const SCHEMA = {
  type: 'object',
  properties: {
    political: { type: 'boolean' },
    lean: { type: 'number' },
    establishment: { type: 'number' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    why: { type: 'string' },
  },
  required: ['political', 'lean', 'establishment', 'confidence', 'why'],
};

function userText(job: BiasSourceJob): string {
  return [
    `Outlet: ${job.name}`,
    ...(job.url ? [`Site: ${job.url}`] : []),
    '',
    `Its ${job.posts.length} most recent posts:`,
    ...job.posts.map((p, i) => `${i + 1}. ${p.subject}${p.summary ? `\n   ${p.summary.replace(/\s+/g, ' ')}` : ''}`),
  ].join('\n');
}

function parse(reply: string): { political: boolean; lean?: number; estab?: number; conf?: string; why?: string } {
  const cleaned = reply.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The model did not return JSON');
  const v = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  if (typeof v.political !== 'boolean') throw new Error('No "political" in the reply');
  const num = (x: unknown) => (typeof x === 'number' ? x : typeof x === 'string' ? Number(x) : undefined);
  return {
    political: v.political,
    lean: num(v.lean),
    estab: num(v.establishment),
    conf: typeof v.confidence === 'string' ? v.confidence : undefined,
    why: typeof v.why === 'string' ? v.why : undefined,
  };
}

export async function runBias(
  config: HelperConfig,
  app: AppClient,
  providers: Provider[],
  doing: (what: string) => void,
  checkAsks: () => Promise<void>,
): Promise<void> {
  if (!config.biasWaiting || config.paused || config.limited) return;
  const model = config.models.find((m) => findProvider(providers, m));
  if (!model) return;
  const provider = findProvider(providers, model)!;
  for (let round = 0; round < 3; round++) {
    const { jobs } = await app.biasClaim(2);
    if (jobs.length === 0) return;
    for (const job of jobs) {
      await checkAsks();
      doing(`rating "${job.name.slice(0, 50)}"`);
      await asActivity('source_rating', async () => {
        activityItem({ source: job.name });
        const base = { sourceId: job.sourceId, provider: model.provider, model: model.name, posts: job.posts.length };
        const started = performance.now();
        const meter = powerMeter();
        try {
          const reply = await provider.complete(model.name, job.prompt, userText(job), { json: true, schema: SCHEMA });
          const seconds = (performance.now() - started) / 1000;
          const r = parse(reply);
          await app.biasResult({ ...base, ok: true, seconds, watts: meter.stop(), political: r.political, lean: r.lean, estab: r.estab, conf: r.conf, why: r.why });
          log(`rated ${job.name} with ${model.name} in ${seconds.toFixed(1)}s: ${r.political ? `lean ${r.lean}, establishment ${r.estab}` : 'not political'}`);
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          log(`rating ${job.name} failed with ${model.name}: ${error}`);
          await app.biasResult({ ...base, ok: false, seconds: (performance.now() - started) / 1000, watts: meter.stop(), error });
        }
      });
    }
  }
}
