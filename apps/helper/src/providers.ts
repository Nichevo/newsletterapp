import type { ModelRef } from '@newsletterapp/shared';
import type { LocalConfig } from './config';
import { OUTPUT_SCHEMA } from './text';
import { contextTokens, pcLimits } from './limits';
import { logCall } from './activity';
import { powerMeter } from './system';
import { onGpu } from './gpupause';

/**
 * One way of running a model. The app decides which model to use (the
 * reader's ordered, switchable list); providers just list and run models.
 */
export interface Provider {
  name: string;
  listModels(): Promise<{ name: string; sizeBytes?: number }[]>;
  /**
   * Returns the model's raw reply. Summaries ask for the summary JSON (the
   * default); highlight asks pass `json: false` for a plain-text answer.
   */
  complete(model: string, system: string, user: string, opts?: CompleteOptions): Promise<string>;
}

export interface CompleteOptions {
  json?: boolean;
  /** With json: the JSON schema to hold the model to, instead of the summary's. */
  schema?: object;
  /** Filled in by the provider with the token counts it reports, for the activity log. */
  usage?: Usage;
}

export interface Usage {
  promptTokens?: number;
  outputTokens?: number;
}

const TIMEOUT_MS = 5 * 60_000;

async function postJson<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return (await res.json()) as T;
}

async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return (await res.json()) as T;
}

/** Whether each Ollama model can chat, by name and digest (a re-pulled model is asked again). */
const chatCapable = new Map<string, boolean>();

/**
 * Asks Ollama what a model can do (/api/show "capabilities"); "completion" means it can chat.
 * Older Ollama versions don't say: then names with "embed" in them are taken to be embedding-only.
 */
async function canChat(baseUrl: string, name: string, digest = ''): Promise<boolean> {
  const key = `${name}@${digest}`;
  const known = chatCapable.get(key);
  if (known !== undefined) return known;
  let ok = !/embed/i.test(name);
  try {
    const res = await fetch(`${baseUrl}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: name }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const caps = ((await res.json()) as { capabilities?: unknown }).capabilities;
      if (Array.isArray(caps) && caps.length) ok = caps.includes('completion');
    } else {
      // Not answered this time: guess by name, and ask again next round.
      return ok;
    }
  } catch {
    return ok;
  }
  chatCapable.set(key, ok);
  return ok;
}

export function ollama(baseUrl: string, keepAlive = '30s'): Provider {
  return {
    name: 'ollama',
    async listModels() {
      const r = await getJson<{ models: { name: string; size?: number; digest?: string }[] }>(`${baseUrl}/api/tags`);
      // Embedding-only models can't write summaries: a model that can't chat (bge-m3, nomic-embed-text...)
      // is never offered to the app, or summaries and questions handed to it fail straight away.
      const out: { name: string; sizeBytes?: number }[] = [];
      for (const m of r.models) {
        if (await canChat(baseUrl, m.name, m.digest)) out.push({ name: m.name, sizeBytes: m.size });
      }
      return out;
    },
    async complete(model, system, user, opts) {
      const json = opts?.json !== false;
      const r = await postJson<{ message?: { content?: string }; prompt_eval_count?: number; eval_count?: number }>(`${baseUrl}/api/chat`, {
        model,
        stream: false,
        // Let the model go soon after the last call of a batch, not Ollama's 5 minutes later.
        keep_alive: keepAlive,
        ...(json ? { format: opts?.schema ?? OUTPUT_SCHEMA } : {}),
        options: { temperature: json ? 0.2 : 0.3, num_ctx: contextTokens(pcLimits.maxChars ?? 24_000) },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      });
      if (opts?.usage) Object.assign(opts.usage, { promptTokens: r.prompt_eval_count, outputTokens: r.eval_count });
      return r.message?.content ?? '';
    },
  };
}

export function openaiCompatible(name: string, baseUrl: string, apiKey?: string): Provider {
  const base = baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  return {
    name,
    async listModels() {
      const r = await getJson<{ data: { id: string }[] }>(`${base}/models`, headers);
      return r.data.map((m) => ({ name: m.id }));
    },
    async complete(model, system, user, opts) {
      const json = opts?.json !== false;
      const r = await postJson<{ choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } }>(
        `${base}/chat/completions`,
        {
          model,
          temperature: json ? 0.2 : 0.3,
          ...(json ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        },
        headers,
      );
      if (opts?.usage) Object.assign(opts.usage, { promptTokens: r.usage?.prompt_tokens, outputTokens: r.usage?.completion_tokens });
      return r.choices?.[0]?.message?.content ?? '';
    },
  };
}

/** Hosted Claude models, kept ready for the digest; only listed when an API key is configured. */
export function anthropic(apiKey: string): Provider {
  const headers = { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
  return {
    name: 'anthropic',
    async listModels() {
      const r = await getJson<{ data: { id: string }[] }>('https://api.anthropic.com/v1/models', headers);
      return r.data.map((m) => ({ name: m.id }));
    },
    async complete(model, system, user, opts) {
      const r = await postJson<{ content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } }>(
        'https://api.anthropic.com/v1/messages',
        { model, max_tokens: 4096, temperature: 0.2, system, messages: [{ role: 'user', content: user }] },
        headers,
      );
      if (opts?.usage) Object.assign(opts.usage, { promptTokens: r.usage?.input_tokens, outputTokens: r.usage?.output_tokens });
      return (r.content ?? []).map((b) => b.text ?? '').join('');
    },
  };
}

export function providersFrom(cfg: LocalConfig): Provider[] {
  const list = [ollama(cfg.ollamaUrl, cfg.keepAlive), ...cfg.openaiCompatible.map((p) => openaiCompatible(p.name, p.baseUrl, p.apiKey))];
  if (cfg.anthropicApiKey) list.push(anthropic(cfg.anthropicApiKey));
  return list.map(logged);
}

/**
 * Writes every model call to the AI activity log, whoever makes it, and holds
 * it back while another program on the PC has asked for the GPU (gpupause.ts).
 * Hosted models don't use the GPU, but they're held too: one rule is simpler
 * for Forge to reason about.
 */
function logged(p: Provider): Provider {
  return {
    ...p,
    complete: (model, system, user, opts) => onGpu(p.name, model, () => logComplete(p, model, system, user, opts)),
  };
}

async function logComplete(p: Provider, model: string, system: string, user: string, opts?: CompleteOptions): Promise<string> {
  const usage: Usage = {};
  const started = Date.now();
  const meter = powerMeter();
  const base = { provider: p.name, model, started, inputChars: system.length + user.length };
  try {
    const reply = await p.complete(model, system, user, { ...opts, usage });
    logCall({ ...base, ended: Date.now(), ok: true, watts: meter.stop(), promptTokens: usage.promptTokens, outputTokens: usage.outputTokens, outputChars: reply.length });
    if (opts?.usage) Object.assign(opts.usage, usage);
    return reply;
  } catch (err) {
    logCall({ ...base, ended: Date.now(), ok: false, error: err instanceof Error ? err.message : String(err), watts: meter.stop(), outputChars: 0 });
    throw err;
  }
}

export const findProvider = (providers: Provider[], ref: ModelRef) => providers.find((p) => p.name === ref.provider);
