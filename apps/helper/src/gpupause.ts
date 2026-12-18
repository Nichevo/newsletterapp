import { HELPER_VERSION, type HelperGpuPause } from '@newsletterapp/shared';
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './config';
import { UPDATED_EXIT_CODE } from './constants';
import { log } from './log';

// Pausing the helper's GPU work from another program on the PC (the owner's
// GPU manager, Forge). Forge writes gpu-pause.json next to the config to ask
// for the GPU, and deletes it (or lets its "until" pass) to give it back.
// While it is there the helper makes no model calls and no embeddings; feed,
// website and article fetches carry on. The helper writes gpu-state.json so
// Forge can see whether it is using the GPU and whether it has paused.
//
// Stopping mid-call: a model call can't be cut short cleanly inside a job,
// so the worker restarts instead (the supervisor starts it again at once).
// Closing the connection makes Ollama stop generating. Summaries it had
// claimed go straight back to the queue; other jobs go back when their
// claim runs out, as after any restart.
//
// The file format is a contract with Forge: plans/forge-gpu-pause-spec.md in
// the project files and the README. Add fields; don't change old ones.

const V = 1;
const pauseFile = () => join(dataDir(), 'gpu-pause.json');
const stateFile = () => join(dataDir(), 'gpu-state.json');
const once = process.argv.includes('--once');

export interface GpuPause {
  by: string;
  reason: string | null;
  /** When the file appeared (its modified time), ms. */
  since: number;
  /** When the pause ends on its own, ms; null = until the file is deleted. */
  until: number | null;
  /** Stop a model call that is already running (default) rather than let it finish. */
  now: boolean;
  /** Unload the Ollama models the helper loaded, to free the graphics memory (default). */
  unload: boolean;
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

function untilOf(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v; // seconds or ms
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

let cached: { mtime: number; pause: GpuPause | null } | null = null;

/** The pause in force now, or null. Reads the file only when it changes. Never throws. */
export function gpuPause(): GpuPause | null {
  try {
    const st = statSync(pauseFile(), { throwIfNoEntry: false });
    if (!st) {
      cached = null;
      return null;
    }
    if (!cached || cached.mtime !== st.mtimeMs) {
      let raw: Record<string, unknown> = {};
      try {
        const body = readFileSync(pauseFile(), 'utf8').replace(/^\uFEFF/, '').trim();
        const parsed = body ? (JSON.parse(body) as unknown) : {};
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
      } catch {
        // Half-written or not JSON: still a pause, with the defaults.
      }
      cached = {
        mtime: st.mtimeMs,
        pause: {
          by: text(raw.by, 40) ?? 'another program',
          reason: text(raw.reason, 200),
          since: Math.round(st.mtimeMs),
          until: untilOf(raw.until),
          now: raw.now !== false,
          unload: raw.unload !== false,
        },
      };
    }
    const p = cached.pause;
    if (p && p.until !== null && Date.now() >= p.until) return null;
    return p;
  } catch {
    return null;
  }
}

/** For the heartbeat: the app shows it on Settings > PC helper and AI. */
export function pauseForApp(): HelperGpuPause | null {
  const p = gpuPause();
  return p ? { by: p.by, reason: p.reason, since: p.since, until: p.until } : null;
}

// ---------- What the helper is doing with the GPU ----------

interface Call {
  provider: string;
  model: string;
  started: number;
}
const running = new Set<Call>();
/** Ollama models this helper has used since it started, to unload on a pause. */
const ollamaModels = new Set<string>();
let ollamaUrl = 'http://127.0.0.1:11434';
/** Summaries claimed but not finished, handed back if the worker stops for a pause. */
const claimed = new Set<string>();
let releaseClaimed: ((ids: string[]) => Promise<unknown>) | null = null;
let lastWritten = '';

export function configureGpuPause(opts: { ollamaUrl: string; release: (ids: string[]) => Promise<unknown> }): void {
  ollamaUrl = opts.ollamaUrl;
  releaseClaimed = opts.release;
  writeState();
  if (once) return;
  // Check every couple of seconds; a stat call costs next to nothing.
  setInterval(() => {
    const p = gpuPause();
    if (p && running.size > 0 && p.now) return void stopForPause(p);
    writeState(p);
    // Paused while idle: Ollama still holds the models for a few minutes, so let them go now.
    if (p?.unload && running.size === 0 && unloadedFor !== p.since) {
      unloadedFor = p.since;
      void unloadModels();
    }
  }, 2000).unref();
}

export const summaryClaimed = (ids: string[]) => ids.forEach((id) => claimed.add(id));
export const summaryFinished = (id: string) => claimed.delete(id);

/**
 * Wraps one GPU call (a model call or an embedding batch). With a pause in
 * force the worker stops before starting it, so nothing past this point runs.
 */
export async function onGpu<T>(provider: string, model: string, fn: () => Promise<T>): Promise<T> {
  const p = gpuPause();
  if (p) await stopForPause(p);
  const call: Call = { provider, model, started: Date.now() };
  running.add(call);
  if (provider === 'ollama' && model) ollamaModels.add(model);
  writeState();
  try {
    return await fn();
  } finally {
    running.delete(call);
    writeState();
    // A pause that came in with now: false waited for this call; the worker stops before the next one.
  }
}

let stopping: Promise<never> | null = null;
let unloadedFor = 0;

/** Hands back claimed summaries, frees the graphics memory and restarts the worker, which then sits out the pause. */
function stopForPause(p: GpuPause): Promise<never> {
  if (once) throw new Error(`GPU paused by ${p.by}`);
  stopping ??= (async () => {
    const cut = running.size > 0;
    log(`GPU paused by ${p.by}${p.reason ? ` (${p.reason})` : ''}: ${cut ? 'stopping the model call in progress' : 'stopping before the next model call'}`);
    writeState(p, true);
    const ids = [...claimed];
    if (ids.length && releaseClaimed) await withLimit(releaseClaimed(ids), 5000).catch(() => undefined);
    if (p.unload) await unloadModels();
    process.exit(UPDATED_EXIT_CODE);
  })();
  return stopping;
}

/** Asks Ollama to drop the models this helper loaded (keep_alive 0). Models other programs loaded are left alone. */
export async function unloadModels(): Promise<void> {
  if (ollamaModels.size === 0) return;
  const loaded = await fetch(`${ollamaUrl}/api/ps`, { signal: AbortSignal.timeout(3000) })
    .then((r) => r.json() as Promise<{ models?: { name?: string; model?: string }[] }>)
    .then((r) => new Set((r.models ?? []).flatMap((m) => [m.name, m.model]).filter(Boolean)))
    .catch(() => null);
  for (const model of [...ollamaModels]) {
    ollamaModels.delete(model);
    if (loaded && !loaded.has(model) && !loaded.has(`${model}:latest`)) continue;
    await fetch(`${ollamaUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, keep_alive: 0 }),
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => r.ok && log(`GPU paused: unloaded ${model} from Ollama`))
      .catch(() => undefined);
  }
}

function withLimit<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  return Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);
}

/** Writes gpu-state.json for Forge when anything in it changes (and once a minute, so Forge can tell the helper is alive). */
function writeState(pause: GpuPause | null = gpuPause(), stoppingNow = false): void {
  try {
    const call = [...running][0];
    const state = {
      v: V,
      helper: HELPER_VERSION,
      pid: process.pid,
      busy: running.size > 0 && !stoppingNow,
      busySince: call ? new Date(call.started).toISOString() : null,
      provider: call?.provider ?? null,
      model: call?.model ?? null,
      paused: Boolean(pause),
      pausedBy: pause?.by ?? null,
      pausedSince: pause ? new Date(pause.since).toISOString() : null,
      pausedUntil: pause?.until ? new Date(pause.until).toISOString() : null,
      // Pause file there but its "until" has passed: Forge should delete it.
      pauseFileExpired: !pause && existsSync(pauseFile()),
    };
    const body = JSON.stringify(state);
    const minute = Math.floor(Date.now() / 60_000);
    if (body === lastWritten && minute === lastMinute) return;
    lastWritten = body;
    lastMinute = minute;
    const tmp = `${stateFile()}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...state, ts: new Date().toISOString() }, null, 2) + '\n');
    renameSync(tmp, stateFile());
  } catch {
    // Forge's status file must never stop the helper.
  }
}
let lastMinute = 0;
