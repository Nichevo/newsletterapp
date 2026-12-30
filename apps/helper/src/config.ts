import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Settings on the PC. Secrets stay here and never go to the app. */
export interface LocalConfig {
  /** e.g. https://app.techylearnings.com */
  appUrl: string;
  /** Cloudflare Access service token for the helper. */
  clientId: string;
  clientSecret: string;
  ollamaUrl: string;
  /** Other OpenAI-compatible servers, e.g. LM Studio on this PC, or a hosted service. */
  openaiCompatible: { name: string; baseUrl: string; apiKey?: string }[];
  /** Optional; only used if a Claude model is switched on in the app. */
  anthropicApiKey?: string;
  /** Characters of newsletter text sent to the model. */
  maxChars: number;
  /** Edge or Chrome for pages built by JavaScript; found on its own when left out. */
  browserPath?: string;
  /** Brave Search API key, for web lookups. Optional; stays on this PC. */
  braveApiKey?: string;
  /** Ollama embedding model for related reading and Likely interesting; null when switched off ("off" in the file). */
  embedModel: string | null;
  /** The AI activity log in ai-activity\ ("activityLog": false turns it off). */
  activityLog: boolean;
  /** Newsdesk on this PC, asked for the News tab's headlines. */
  newsdeskUrl: string;
  /** MarketMonitor's page for the News tab's Economy part: a file it writes on this PC. */
  marketsFile: string;
  /** Days of activity log files kept. */
  activityLogDays: number;
  /**
   * How long Ollama keeps a model in graphics memory after the helper's last call to it
   * (Ollama's own default is 5 minutes). Short, so the GPU is let go soon after a batch.
   */
  keepAlive: string;
}

/** %LOCALAPPDATA%\NewsletterHelper on Windows, ~/.newsletter-helper elsewhere. */
export function dataDir(): string {
  const base = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'NewsletterHelper') : join(homedir(), '.newsletter-helper');
  if (!existsSync(base)) mkdirSync(base, { recursive: true });
  return base;
}

export const configPath = () => process.env.HELPER_CONFIG ?? join(dataDir(), 'config.json');

function toList(value: unknown): LocalConfig['openaiCompatible'] {
  if (Array.isArray(value)) return value;
  return value && typeof value === 'object' && 'baseUrl' in value ? [value as LocalConfig['openaiCompatible'][number]] : [];
}

export function loadConfig(): LocalConfig {
  const path = configPath();
  if (!existsSync(path)) throw new Error(`No config at ${path}. Run install-helper.ps1 first.`);
  // Windows PowerShell 5 saves UTF-8 with a BOM, which JSON.parse rejects.
  const raw = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) as Partial<LocalConfig>;
  if (!raw.appUrl || !raw.clientId || !raw.clientSecret) throw new Error(`${path} needs appUrl, clientId and clientSecret`);
  return {
    appUrl: raw.appUrl.replace(/\/+$/, ''),
    clientId: raw.clientId,
    clientSecret: raw.clientSecret,
    ollamaUrl: (raw.ollamaUrl ?? 'http://127.0.0.1:11434').replace(/\/+$/, ''),
    // PowerShell 5's ConvertTo-Json turns an empty list into {} and a one-item list into the bare item.
    openaiCompatible: toList(raw.openaiCompatible),
    anthropicApiKey: raw.anthropicApiKey,
    maxChars: raw.maxChars ?? 24_000,
    browserPath: raw.browserPath,
    braveApiKey: typeof raw.braveApiKey === 'string' && raw.braveApiKey.trim() ? raw.braveApiKey.trim() : undefined,
    embedModel: embedModel(raw.embedModel),
    newsdeskUrl: (typeof raw.newsdeskUrl === 'string' && raw.newsdeskUrl.trim() ? raw.newsdeskUrl.trim() : 'http://127.0.0.1:8020').replace(/\/+$/, ''),
    marketsFile:
      typeof raw.marketsFile === 'string' && raw.marketsFile.trim()
        ? raw.marketsFile.trim()
        : join(process.env.LOCALAPPDATA ?? homedir(), 'MarketMonitor prices', 'reader.markets.json'),
    activityLog: raw.activityLog !== false,
    activityLogDays: typeof raw.activityLogDays === 'number' && raw.activityLogDays > 0 ? raw.activityLogDays : 30,
    keepAlive: typeof raw.keepAlive === 'string' && /^\d+(ms|s|m|h)?$/.test(raw.keepAlive.trim()) ? raw.keepAlive.trim() : '30s',
  };
}

function embedModel(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return 'nomic-embed-text';
  return /^(off|none|false)$/i.test(value.trim()) ? null : value.trim();
}
