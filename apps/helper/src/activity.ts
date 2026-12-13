import { HELPER_VERSION } from '@newsletterapp/shared';
import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { dataDir } from './config';

// The AI activity log: one JSON line per model call, in daily files under
// %LOCALAPPDATA%\NewsletterHelper\ai-activity, for other tools on the PC to
// read. The format is described in the helper's README section; keep it
// backwards compatible (add fields, never change one without bumping V).

const V = 1;

export type ActivityKind =
  | 'summary'
  | 'ask'
  | 'story_note'
  | 'key_sentences'
  | 'studies'
  | 'catch_up'
  | 'review'
  | 'follow'
  | 'suggest'
  | 'test_run'
  | 'embed'
  | 'source_rating'
  | 'other';

/** What the helper is working on, so a model call deep inside can say what it was for. */
interface Context {
  kind: ActivityKind;
  itemId?: string | null;
  title?: string | null;
  source?: string | null;
}

const context = new AsyncLocalStorage<Context>();

let enabled = true;
let keepDays = 30;

export function configureActivity(opts: { enabled: boolean; keepDays: number }): void {
  enabled = opts.enabled;
  keepDays = Math.max(1, Math.round(opts.keepDays));
}

/** Runs `fn` with model calls inside it logged as `kind`. */
export function asActivity<T>(kind: ActivityKind, fn: () => Promise<T>): Promise<T> {
  return context.run({ kind }, fn);
}

/** Names the article the current job is about, until the next call. */
export function activityItem(item: { itemId?: string | null; title?: string | null; source?: string | null }): void {
  const ctx = context.getStore();
  if (!ctx) return;
  ctx.itemId = item.itemId ?? null;
  ctx.title = item.title ?? null;
  ctx.source = item.source ?? null;
}

export interface CallRecord {
  provider: string;
  model: string;
  started: number;
  ended: number;
  ok: boolean;
  error?: string | null;
  watts?: number;
  promptTokens?: number | null;
  outputTokens?: number | null;
  inputChars: number;
  outputChars: number;
  items?: number;
  /** Overrides the surrounding context, e.g. embeddings. */
  kind?: ActivityKind;
}

const folder = () => join(dataDir(), 'ai-activity');
const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const num = (n: number | null | undefined, places: number) => (typeof n === 'number' && Number.isFinite(n) ? Number(n.toFixed(places)) : null);

let prunedFor = '';

/** Deletes day files older than keepDays, once a day. */
function prune(today: string): void {
  if (prunedFor === today) return;
  prunedFor = today;
  const cutoff = localDate(new Date(Date.now() - keepDays * 86_400_000));
  for (const name of readdirSync(folder())) {
    const m = /^ai-activity-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name);
    if (m && m[1]! < cutoff) {
      try {
        unlinkSync(join(folder(), name));
      } catch {
        // Locked by a reader; try again tomorrow.
      }
    }
  }
}

/** Appends one line for a finished model call. Never throws. */
export function logCall(r: CallRecord): void {
  if (!enabled) return;
  try {
    const ctx = context.getStore();
    const seconds = (r.ended - r.started) / 1000;
    const end = new Date(r.ended);
    const line = {
      v: V,
      ts: end.toISOString(),
      start: new Date(r.started).toISOString(),
      host: hostname(),
      helper: HELPER_VERSION,
      kind: r.kind ?? ctx?.kind ?? 'other',
      provider: r.provider,
      model: r.model,
      ok: r.ok,
      error: r.ok ? null : (r.error ?? 'failed').slice(0, 300),
      seconds: num(seconds, 2),
      gpu_watts: num(r.watts, 0),
      energy_wh: typeof r.watts === 'number' ? num((r.watts * seconds) / 3600, 3) : null,
      prompt_tokens: r.promptTokens ?? null,
      output_tokens: r.outputTokens ?? null,
      input_chars: r.inputChars,
      output_chars: r.outputChars,
      items: r.items ?? 1,
      item_id: r.kind === 'embed' ? null : (ctx?.itemId ?? null),
      title: r.kind === 'embed' ? null : (ctx?.title?.slice(0, 80) ?? null),
      source: r.kind === 'embed' ? null : (ctx?.source ?? null),
    };
    if (!existsSync(folder())) mkdirSync(folder(), { recursive: true });
    const today = localDate(end);
    appendFileSync(join(folder(), `ai-activity-${today}.jsonl`), JSON.stringify(line) + '\n');
    prune(today);
  } catch {
    // The activity log must never stop the helper.
  }
}
