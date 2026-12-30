import { MARKETS_STALE_MS, NEWS_STALE_MS, type NewsStory, type NewsView } from '@newsletterapp/shared';
import { api } from './api';

/** The News page as last loaded, shared by the tab and its story pages, so opening a story loads nothing. */
let view: NewsView | null = null;
/** Opened on this device since the page loaded; the account's own list comes with the page. */
const opened = new Set<number>();
/** Articles kept from story pages this visit: web address -> the saved copy's id. */
export const kept = new Map<string, string>();
/** Where the News tab was scrolled to and which topic was picked, for coming back from a story. */
export const place: { y: number; topic: string | null } = { y: 0, topic: null };

export const loadedNews = () => view;

export async function loadNews(): Promise<NewsView> {
  view = await api.news();
  return view;
}

/** News switched off or its settings changed: load afresh next time. */
export function forgetNews() {
  view = null;
  place.y = 0;
}

export const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);

/** The stored page, unless it is too old to show as news. */
export function freshPage(v: NewsView) {
  return v.latest && Date.now() - ms(v.latest.edition.made_at) < NEWS_STALE_MS ? v.latest : null;
}

/** The newest market moves, unless they are too old to show. */
export const freshMarkets = (v: NewsView) => (v.markets && Date.now() - ms(v.markets.page.made_at) < MARKETS_STALE_MS ? v.markets.page : null);

export function findStory(v: NewsView, id: number): NewsStory | null {
  const p = v.latest?.page;
  return p ? ([...p.top, ...(p.home ?? []), ...(p.for_you ?? []), ...(p.economy ?? [])].find((s) => s.id === id) ?? null) : null;
}

export const isSeen = (v: NewsView, id: number) => opened.has(id) || v.seen.some((s) => s.id === id);

export function markSeen(v: NewsView, id: number) {
  if (isSeen(v, id)) return;
  opened.add(id);
  api.newsSeen(id);
}

const TOPIC: Record<string, string> = {
  markets: 'Markets',
  economy: 'Economy',
  conflict: 'Conflict',
  politics: 'Politics',
  population: 'Health and people',
  cyber: 'Cyber',
  technology: 'Technology',
  society: 'Society',
  climate: 'Climate',
  food: 'Food',
  infrastructure: 'Infrastructure',
};
export const topicName = (key: string) => TOPIC[key] ?? key.charAt(0).toUpperCase() + key.slice(1);

/** The Economy page takes both of these topics, with the market moves under them. */
export const ECONOMY = 'economy';
export const isEconomic = (s: NewsStory) => s.topics.some((t) => t === 'economy' || t === 'markets');

/** Newsdesk names countries by three letters; the likely homes are spelled out. */
const COUNTRY: Record<string, string> = {
  NZL: 'New Zealand',
  AUS: 'Australia',
  GBR: 'United Kingdom',
  USA: 'United States',
  CAN: 'Canada',
  IRL: 'Ireland',
};
export const homeName = (code: string) => COUNTRY[code] ?? 'At home';

/** Only ordinary web addresses become links. */
export const webUrl = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : null);

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** "Thu 31 Dec" from a plain date. */
export function dayName(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Why there is no news to show, from what the PC last heard. */
export function whyNoNews(v: Pick<NewsView, 'look' | 'helperSeenAt'>): string {
  const now = Date.now();
  if (!v.helperSeenAt || now - v.helperSeenAt > 15 * 60_000) return "Your PC isn't online, so nothing can be sent. News comes back when it is.";
  if (!v.look) return "Your PC hasn't asked Newsdesk yet. It does within a minute or so, once its helper has updated itself.";
  if (v.look.problem) return `${v.look.problem}. The PC tries again every 15 minutes.`;
  if (v.look.mode === 'trial') return 'Newsdesk is in its trial: it works out what it would send, but sends nothing. On the PC, set System > Reader news to On.';
  if (v.look.mode === 'off') return "Sending news is switched off in Newsdesk. It's under System > Reader news on the PC.";
  return "Newsdesk answered, and will send a page when there's something worth it.";
}
